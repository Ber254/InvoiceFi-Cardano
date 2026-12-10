//// InvoiceFi validation logic (spend + mint).
////
//// Design rules, in order of importance:
////
//// 1. The tUSD in the script UTxO is only ever moved by exact deltas that the
////    rules below compute. The continuing output must change the tUSD balance
////    by exactly the expected amount, keep the state NFT, and leave every
////    other token untouched (no adding, no removing foreign tokens).
//// 2. Exactly one UTxO of this script is spent per transaction. Together with
////    (1) this closes double-satisfaction: one payment can never be counted
////    for two operations. (Mutation testing showed this is defence in depth:
////    "exactly one continuing output" already blocks the known variants.
////    It is kept because it is cheap and removes the whole attack class.)
//// 3. Participation tokens are only minted/burned while the spend validator
////    runs and checks the *entire* mint field of the policy.
//// 4. State-NFT authenticity: the UTxO must hold exactly one token of the
////    script's own policy and its name must carry the `INV-` prefix. Only
////    `Create` can mint it, after validating the initial datum.
////
//// Deliberate deviation from the ContractsLibrary composability guideline
//// (§1.1, "do not assert tx shape"): rule 2 constrains the number of script
//// inputs. It is a security requirement here and is documented in the README.

use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{blake2b_256}
use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use contracts_library/authorization.{is_authorized}
use invoicefi/types.{
  Accept, Action, Cancel, Claim, Contribute, Create, Disburse, Funded,
  InvoiceDatum, MintAction, Open, Operate, PendingAcceptance, Refund, Repaid,
  Repay, doc_hash_len, nft_prefix, prefix_len, share_prefix, suffix_len,
  tusd_name,
}

// ---------------------------------------------------------------- names -----

/// State-NFT name: `INV-` ++ first 28 bytes of blake2b_256(index_byte ++ tx_id).
/// The index is PREPENDED as one byte (`bytearray.push`), so seeds with index > 255 are rejected
/// (the builtin `push` fails), which is harmless: pick another seed UTxO.
pub fn nft_name_for(seed: OutputReference) -> AssetName {
  let digest = blake2b_256(
    bytearray.push(seed.transaction_id, seed.output_index),
  )
  bytearray.concat(nft_prefix, bytearray.take(digest, suffix_len))
}

/// Participation-token name: same suffix as the NFT, `SHR-` prefix.
pub fn share_name_for(nft_name: AssetName) -> AssetName {
  bytearray.concat(share_prefix, bytearray.drop(nft_name, prefix_len))
}

// -------------------------------------------------------------- helpers -----

fn authorized(tx: Transaction, who: Credential) -> Bool {
  is_authorized(who, tx.extra_signatories, tx.withdrawals)
}

fn is_own(output: Output, own_hash: PolicyId) -> Bool {
  output.address.payment_credential == Script(own_hash)
}

/// The whole mint field under the script's own policy is exactly `expected`
/// (same names, same quantities, nothing else).
fn own_mint_is(
  tx: Transaction,
  own_hash: PolicyId,
  expected: List<Pair<AssetName, Int>>,
) -> Bool {
  let actual = dict.to_pairs(assets.tokens(tx.mint, own_hash))
  list.length(actual) == list.length(expected) && list.all(
    expected,
    fn(Pair(name, qty)) { assets.quantity_of(tx.mint, own_hash, name) == qty },
  )
}

/// Non-ADA value change from `before` to `after` is exactly `expected`, and
/// the ADA (min-UTxO) never decreases. Everything not named in `expected`,
/// foreign tokens included, must be identical.
fn value_moves(before: Output, after: Output, expected: Assets) -> Bool {
  let delta = assets.merge(after.value, assets.negate(before.value))
    |> assets.without_lovelace
  assets.lovelace_of(after.value) >= assets.lovelace_of(before.value) && assets.flatten(
    delta,
  ) == assets.flatten(expected)
}

fn tusd_delta(tusd_policy: PolicyId, quantity: Int) -> Assets {
  assets.from_asset(tusd_policy, tusd_name, quantity)
}

fn before_deadline(tx: Transaction, d: InvoiceDatum) -> Bool {
  interval.is_entirely_before(tx.validity_range, d.funding_deadline)
}

fn after_deadline(tx: Transaction, d: InvoiceDatum) -> Bool {
  interval.is_entirely_after(tx.validity_range, d.funding_deadline)
}

/// Floor share of `funds` for `burned` of `outstanding` tokens (integers only).
pub fn share_of(funds: Int, burned: Int, outstanding: Int) -> Int {
  funds * burned / outstanding
}

type Ctx {
  tusd_policy: PolicyId,
  own: Output,
  own_hash: PolicyId,
  nft_name: AssetName,
  share_name: AssetName,
}

/// The single continuing output at the script address, with its datum.
fn next_state(ctx: Ctx, tx: Transaction) -> (Output, InvoiceDatum) {
  expect [out] = list.filter(tx.outputs, fn(o) { is_own(o, ctx.own_hash) })
  expect out.address == ctx.own.address
  expect InlineDatum(raw) = out.datum
  expect next: InvoiceDatum = raw
  (out, next)
}

/// Common shape of every transition that keeps the operation alive.
fn step(
  ctx: Ctx,
  tx: Transaction,
  mint: List<Pair<AssetName, Int>>,
  delta: Assets,
  expected: InvoiceDatum,
) -> Bool {
  let (out, next) = next_state(ctx, tx)
  own_mint_is(tx, ctx.own_hash, mint) && value_moves(ctx.own, out, delta) && next == expected
}

// --------------------------------------------------------------- spend ------

/// Validates spending the operation UTxO `own_ref` with `action`.
pub fn check_spend(
  tusd_policy: PolicyId,
  d: InvoiceDatum,
  action: Action,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(own_in) = list.find(
    tx.inputs,
    fn(i) { i.output_reference == own_ref },
  )
  let own = own_in.output
  expect Script(own_hash) = own.address.payment_credential
  expect [Pair(nft_name, 1)] = dict.to_pairs(assets.tokens(own.value, own_hash))
  let ctx = Ctx {
    tusd_policy,
    own,
    own_hash,
    nft_name,
    share_name: share_name_for(nft_name),
  }
  // (2) one operation per transaction; (4) genuine state NFT.
  list.count(tx.inputs, fn(i) { is_own(i.output, own_hash) }) == 1 && bytearray.starts_with(
    nft_name,
    nft_prefix,
  ) && when action is {
    Accept -> accept(ctx, d, tx)
    Contribute -> contribute(ctx, d, tx)
    Disburse -> disburse(ctx, d, tx)
    Repay -> repay(ctx, d, tx)
    Claim -> claim(ctx, d, tx)
    Refund -> refund(ctx, d, tx)
    Cancel -> cancel(ctx, d, tx)
  }
}

/// Buyer acknowledges the delivery and commits to pay the contract.
fn accept(ctx: Ctx, d: InvoiceDatum, tx: Transaction) -> Bool {
  d.status == PendingAcceptance && authorized(tx, d.buyer) && before_deadline(
    tx,
    d,
  ) && step(ctx, tx, [], assets.zero, InvoiceDatum { ..d, status: Open })
}

/// Investor deposits tUSD and receives participation tokens 1:1.
fn contribute(ctx: Ctx, d: InvoiceDatum, tx: Transaction) -> Bool {
  let x = assets.quantity_of(tx.mint, ctx.own_hash, ctx.share_name)
  d.status == Open && before_deadline(tx, d) && x > 0 && d.total_contributed + x <= d.financing_amount && step(
    ctx,
    tx,
    [Pair(ctx.share_name, x)],
    tusd_delta(ctx.tusd_policy, x),
    InvoiceDatum {
      ..d,
      total_contributed: d.total_contributed + x,
      tokens_remaining: d.tokens_remaining + x,
    },
  )
}

/// Anyone may release the financed amount to the producer once the target is
/// complete (no time condition: a funded operation can never be refunded).
fn disburse(ctx: Ctx, d: InvoiceDatum, tx: Transaction) -> Bool {
  d.status == Open && d.total_contributed == d.financing_amount && assets.quantity_of(
    ctx.own.value,
    ctx.tusd_policy,
    tusd_name,
  ) >= d.financing_amount && list.any(
    tx.outputs,
    fn(o) {
      o.address == d.producer && assets.quantity_of(
        o.value,
        ctx.tusd_policy,
        tusd_name,
      ) >= d.financing_amount
    },
  ) && step(
    ctx,
    tx,
    [],
    tusd_delta(ctx.tusd_policy, -d.financing_amount),
    InvoiceDatum { ..d, status: Funded },
  )
}

/// Buyer deposits exactly the full invoice amount (late payment allowed).
fn repay(ctx: Ctx, d: InvoiceDatum, tx: Transaction) -> Bool {
  d.status == Funded && authorized(tx, d.buyer) && step(
    ctx,
    tx,
    [],
    tusd_delta(ctx.tusd_policy, d.invoice_amount),
    InvoiceDatum { ..d, status: Repaid },
  )
}

/// Holder burns `k` tokens and withdraws floor(funds * k / outstanding).
/// The holder that burns the last tokens takes whatever is left and closes
/// the operation by burning the state NFT.
fn claim(ctx: Ctx, d: InvoiceDatum, tx: Transaction) -> Bool {
  let k = -assets.quantity_of(tx.mint, ctx.own_hash, ctx.share_name)
  d.status == Repaid && redeem_shares(
    ctx,
    d,
    tx,
    k,
    InvoiceDatum { ..d, tokens_remaining: d.tokens_remaining - k },
  )
}

/// After the funding deadline, an incomplete operation returns contributions.
fn refund(ctx: Ctx, d: InvoiceDatum, tx: Transaction) -> Bool {
  let k = -assets.quantity_of(tx.mint, ctx.own_hash, ctx.share_name)
  d.status == Open && after_deadline(tx, d) && d.total_contributed < d.financing_amount && redeem_shares(
    ctx,
    d,
    tx,
    k,
    InvoiceDatum {
      ..d,
      total_contributed: d.total_contributed - k,
      tokens_remaining: d.tokens_remaining - k,
    },
  )
}

fn redeem_shares(
  ctx: Ctx,
  d: InvoiceDatum,
  tx: Transaction,
  k: Int,
  expected_next: InvoiceDatum,
) -> Bool {
  k > 0 && k <= d.tokens_remaining && if k == d.tokens_remaining {
    own_mint_is(
      tx,
      ctx.own_hash,
      [Pair(ctx.nft_name, -1), Pair(ctx.share_name, -k)],
    )
  } else {
    let funds = assets.quantity_of(ctx.own.value, ctx.tusd_policy, tusd_name)
    let payout = share_of(funds, k, d.tokens_remaining)
    step(
      ctx,
      tx,
      [Pair(ctx.share_name, -k)],
      tusd_delta(ctx.tusd_policy, -payout),
      expected_next,
    )
  }
}

/// Producer closes an operation that holds no contributions.
fn cancel(ctx: Ctx, d: InvoiceDatum, tx: Transaction) -> Bool {
  ( d.status == PendingAcceptance || d.status == Open ) && d.total_contributed == 0 && d.tokens_remaining == 0 && authorized(
    tx,
    d.producer.payment_credential,
  ) && own_mint_is(tx, ctx.own_hash, [Pair(ctx.nft_name, -1)])
}

// ---------------------------------------------------------------- mint ------

/// Validates the script's mint handler. `own_hash` is the policy id, which is
/// also the script hash.
pub fn check_mint(
  verifier: Credential,
  redeemer: MintAction,
  own_hash: PolicyId,
  tx: Transaction,
) -> Bool {
  when redeemer is {
    Create { seed } -> create(verifier, seed, own_hash, tx)
    // The spend validator (exactly one run) checks the whole mint field.
    Operate -> list.any(tx.inputs, fn(i) { is_own(i.output, own_hash) })
  }
}

/// Producer and verifier create a new operation in `PendingAcceptance`.
fn create(
  verifier: Credential,
  seed: OutputReference,
  own_hash: PolicyId,
  tx: Transaction,
) -> Bool {
  expect Some(_) = list.find(tx.inputs, fn(i) { i.output_reference == seed })
  let nft_name = nft_name_for(seed)
  expect [out] = list.filter(tx.outputs, fn(o) { is_own(o, own_hash) })
  expect InlineDatum(raw) = out.datum
  expect d: InvoiceDatum = raw
  authorized(tx, verifier) && authorized(tx, d.producer.payment_credential) && d.producer.payment_credential != Script(
    own_hash,
  ) && own_mint_is(tx, own_hash, [Pair(nft_name, 1)]) && out.address == address.from_script(
    own_hash,
  ) && assets.flatten(assets.without_lovelace(out.value)) == assets.flatten(
    assets.from_asset(own_hash, nft_name, 1),
  ) && valid_initial_datum(d)
}

fn valid_initial_datum(d: InvoiceDatum) -> Bool {
  d.status == PendingAcceptance && d.total_contributed == 0 && d.tokens_remaining == 0 && 0 < d.financing_amount && d.financing_amount < d.invoice_amount && 0 < d.funding_deadline && d.funding_deadline < d.due_date && bytearray.length(
    d.invoice_hash,
  ) == doc_hash_len && bytearray.length(d.delivery_hash) == doc_hash_len
}
