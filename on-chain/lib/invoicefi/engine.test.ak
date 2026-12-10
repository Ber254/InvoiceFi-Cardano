//// InvoiceFi test-suite: happy paths, full lifecycle, refund and attacks.
////
//// Attack tests are `fail` tests. Each one takes a transaction that is proved
//// valid by a happy-path test and changes exactly one thing, so a `fail` test
//// cannot pass because of an unrelated fixture mistake.

use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use invoicefi/engine
use invoicefi/fixtures.{
  ada, base, buyer_key, deadline, fake_tusd, funded, invoice, junk, late,
  min_ada, nft, on_time, op_input, op_input_with, op_output, op_output_with,
  op_tx, op_value, open_with, other_nft, other_op_input, other_seed, other_share,
  own_hash, own_token, pending, producer_addr, producer_key, repaid, script_addr,
  seed, seed_input, share, straddling, stranger_key, sum, target, tusd, tusd_of,
  tx, verifier, verifier_key, wallet_output,
}
use invoicefi/types.{
  Accept, Action, Cancel, Claim, Contribute, Create, Disburse, Funded,
  InvoiceDatum, Open, Operate, PendingAcceptance, Refund, Repaid, Repay,
}

fn run(d: InvoiceDatum, action: Action, t: Transaction) -> Bool {
  engine.check_spend(tusd(), d, action, fixtures.op_ref(), t)
}

fn mint_create(t: Transaction) -> Bool {
  engine.check_mint(verifier(), Create { seed: seed() }, own_hash(), t)
}

// ======================================================================= //
// CREATE
// ======================================================================= //

fn create_tx_with(d: InvoiceDatum, signers: List<ByteArray>) -> Transaction {
  tx(
    [seed_input()],
    [op_output_with(d, sum([ada(min_ada), own_token(nft(), 1)]))],
    own_token(nft(), 1),
    interval.everything,
    signers,
  )
}

fn create_tx() -> Transaction {
  create_tx_with(pending(), [verifier_key(), producer_key()])
}

test create_ok() {
  mint_create(create_tx())
}

test create_fail_without_verifier() fail {
  mint_create(create_tx_with(pending(), [producer_key()]))
}

test create_fail_without_producer() fail {
  mint_create(create_tx_with(pending(), [verifier_key()]))
}

test create_fail_signed_by_stranger_only() fail {
  mint_create(create_tx_with(pending(), [stranger_key()]))
}

test create_fail_financing_equals_invoice() fail {
  mint_create(
    create_tx_with(
      InvoiceDatum { ..pending(), financing_amount: invoice },
      [verifier_key(), producer_key()],
    ),
  )
}

test create_fail_financing_zero() fail {
  mint_create(
    create_tx_with(
      InvoiceDatum { ..pending(), financing_amount: 0 },
      [verifier_key(), producer_key()],
    ),
  )
}

test create_fail_deadline_not_before_due_date() fail {
  mint_create(
    create_tx_with(
      InvoiceDatum { ..pending(), due_date: deadline },
      [verifier_key(), producer_key()],
    ),
  )
}

test create_fail_not_pending() fail {
  mint_create(create_tx_with(base(Open), [verifier_key(), producer_key()]))
}

test create_fail_preloaded_contributions() fail {
  mint_create(
    create_tx_with(
      InvoiceDatum { ..pending(), total_contributed: 1, tokens_remaining: 1 },
      [verifier_key(), producer_key()],
    ),
  )
}

test create_fail_short_document_hash() fail {
  mint_create(
    create_tx_with(
      InvoiceDatum { ..pending(), invoice_hash: #"aabb" },
      [verifier_key(), producer_key()],
    ),
  )
}

test create_fail_seed_not_spent() fail {
  let t = create_tx()
  mint_create(Transaction { ..t, inputs: [] })
}

test create_fail_nft_with_wrong_name() fail {
  let t = create_tx()
  mint_create(Transaction { ..t, mint: own_token(other_nft(), 1) })
}

test create_fail_extra_token_minted() fail {
  let t = create_tx()
  mint_create(
    Transaction { ..t, mint: sum([own_token(nft(), 1), own_token(share(), 5)]) },
  )
}

test create_fail_two_nfts() fail {
  let t = create_tx()
  mint_create(Transaction { ..t, mint: own_token(nft(), 2) })
}

test create_fail_output_to_other_address() fail {
  let t = create_tx()
  mint_create(
    Transaction {
      ..t,
      outputs: [
        wallet_output(producer_addr(), sum([ada(min_ada), own_token(nft(), 1)])),
      ],
    },
  )
}

test create_fail_output_carries_extra_value() fail {
  let t = create_tx()
  mint_create(
    Transaction {
      ..t,
      outputs: [
        op_output_with(
          pending(),
          sum([ada(min_ada), own_token(nft(), 1), tusd_of(tusd(), 5)]),
        ),
      ],
    },
  )
}

// A malicious producer cannot point the payout back at the script itself.
test create_fail_producer_is_the_script() fail {
  mint_create(
    create_tx_with(
      InvoiceDatum { ..pending(), producer: script_addr() },
      [verifier_key(), producer_key()],
    ),
  )
}

// ======================================================================= //
// ACCEPT
// ======================================================================= //

fn accept_tx(signers: List<ByteArray>, v: interval.Interval) -> Transaction {
  op_tx(pending(), 0, base(Open), 0, assets.zero, v, signers)
}

test accept_ok() {
  run(pending(), Accept, accept_tx([buyer_key()], on_time()))
}

test accept_fail_without_buyer() fail {
  run(pending(), Accept, accept_tx([stranger_key()], on_time()))
}

test accept_fail_producer_cannot_accept_for_buyer() fail {
  run(pending(), Accept, accept_tx([producer_key(), verifier_key()], on_time()))
}

test accept_fail_after_deadline() fail {
  run(pending(), Accept, accept_tx([buyer_key()], late()))
}

test accept_fail_when_already_open() fail {
  let t = op_tx(
    base(Open),
    0,
    base(Open),
    0,
    assets.zero,
    on_time(),
    [buyer_key()],
  )
  run(base(Open), Accept, t)
}

test accept_fail_changes_invoice_amount() fail {
  let t = op_tx(
    pending(),
    0,
    InvoiceDatum { ..base(Open), invoice_amount: invoice + 1 },
    0,
    assets.zero,
    on_time(),
    [buyer_key()],
  )
  run(pending(), Accept, t)
}

test accept_fail_swaps_buyer() fail {
  let t = op_tx(
    pending(),
    0,
    InvoiceDatum { ..base(Open), buyer: VerificationKey(stranger_key()) },
    0,
    assets.zero,
    on_time(),
    [buyer_key()],
  )
  run(pending(), Accept, t)
}

test accept_fail_mints_tokens() fail {
  let t = op_tx(
    pending(),
    0,
    base(Open),
    0,
    own_token(share(), 1),
    on_time(),
    [buyer_key()],
  )
  run(pending(), Accept, t)
}

// ======================================================================= //
// CONTRIBUTE
// ======================================================================= //

fn contribute_tx(
  d_in: InvoiceDatum,
  q_in: Int,
  x_minted: Int,
  x_deposited: Int,
  d_out: InvoiceDatum,
  v: interval.Interval,
) -> Transaction {
  op_tx(
    d_in,
    q_in,
    d_out,
    q_in + x_deposited,
    own_token(share(), x_minted),
    v,
    [],
  )
}

fn after_contribution(c: Int, x: Int) -> InvoiceDatum {
  open_with(c + x)
}

test contribute_ok_first() {
  let x = 3_000_000_000
  run(
    open_with(0),
    Contribute,
    contribute_tx(open_with(0), 0, x, x, after_contribution(0, x), on_time()),
  )
}

test contribute_ok_up_to_target_exactly() {
  let x = 3_000_000_000
  run(
    open_with(5_500_000_000),
    Contribute,
    contribute_tx(
      open_with(5_500_000_000),
      5_500_000_000,
      x,
      x,
      after_contribution(5_500_000_000, x),
      on_time(),
    ),
  )
}

test contribute_fail_before_acceptance() fail {
  let x = 1_000_000
  run(
    pending(),
    Contribute,
    contribute_tx(pending(), 0, x, x, open_with(x), on_time()),
  )
}

test contribute_fail_after_deadline() fail {
  let x = 1_000_000
  run(
    open_with(0),
    Contribute,
    contribute_tx(open_with(0), 0, x, x, after_contribution(0, x), late()),
  )
}

test contribute_fail_straddling_deadline() fail {
  let x = 1_000_000
  run(
    open_with(0),
    Contribute,
    contribute_tx(open_with(0), 0, x, x, after_contribution(0, x), straddling()),
  )
}

test contribute_fail_above_target() fail {
  let x = 3_000_000_000
  run(
    open_with(6_000_000_000),
    Contribute,
    contribute_tx(
      open_with(6_000_000_000),
      6_000_000_000,
      x,
      x,
      after_contribution(6_000_000_000, x),
      on_time(),
    ),
  )
}

test contribute_fail_mint_without_deposit() fail {
  let x = 3_000_000_000
  run(
    open_with(0),
    Contribute,
    contribute_tx(open_with(0), 0, x, 0, after_contribution(0, x), on_time()),
  )
}

test contribute_fail_mint_more_than_deposit() fail {
  let x = 3_000_000_000
  run(
    open_with(0),
    Contribute,
    contribute_tx(
      open_with(0),
      0,
      x,
      x - 1,
      after_contribution(0, x),
      on_time(),
    ),
  )
}

test contribute_fail_mint_zero() fail {
  run(
    open_with(0),
    Contribute,
    contribute_tx(open_with(0), 0, 0, 0, open_with(0), on_time()),
  )
}

test contribute_fail_negative_mint() fail {
  run(
    open_with(1_000),
    Contribute,
    contribute_tx(open_with(1_000), 1_000, -1_000, 0, open_with(0), on_time()),
  )
}

test contribute_fail_deposit_in_fake_tusd() fail {
  let x = 3_000_000_000
  let t = tx(
    [op_input(open_with(0), 0)],
    [
      op_output_with(
        after_contribution(0, x),
        sum([ada(min_ada), own_token(nft(), 1), tusd_of(fake_tusd(), x)]),
      ),
    ],
    own_token(share(), x),
    on_time(),
    [],
  )
  run(open_with(0), Contribute, t)
}

test contribute_fail_mints_shares_of_another_operation() fail {
  let x = 3_000_000_000
  let t = op_tx(
    open_with(0),
    0,
    after_contribution(0, x),
    x,
    own_token(other_share(), x),
    on_time(),
    [],
  )
  run(open_with(0), Contribute, t)
}

test contribute_fail_mints_extra_token_name() fail {
  let x = 3_000_000_000
  let t = op_tx(
    open_with(0),
    0,
    after_contribution(0, x),
    x,
    sum([own_token(share(), x), own_token(other_share(), 1)]),
    on_time(),
    [],
  )
  run(open_with(0), Contribute, t)
}

test contribute_fail_datum_not_updated() fail {
  let x = 3_000_000_000
  run(
    open_with(0),
    Contribute,
    contribute_tx(open_with(0), 0, x, x, open_with(0), on_time()),
  )
}

test contribute_fail_tokens_remaining_not_updated() fail {
  let x = 3_000_000_000
  run(
    open_with(0),
    Contribute,
    contribute_tx(
      open_with(0),
      0,
      x,
      x,
      InvoiceDatum { ..open_with(x), tokens_remaining: 0 },
      on_time(),
    ),
  )
}

// ---- immutable datum fields: each mutation must be rejected ---------------

fn contribute_with_mutation(next: InvoiceDatum) -> Bool {
  let x = 3_000_000_000
  run(
    open_with(0),
    Contribute,
    contribute_tx(open_with(0), 0, x, x, next, on_time()),
  )
}

fn contributed() -> InvoiceDatum {
  open_with(3_000_000_000)
}

test contribute_baseline_for_mutation_tests() {
  contribute_with_mutation(contributed())
}

test mutation_fail_producer() fail {
  contribute_with_mutation(
    InvoiceDatum {
      ..contributed(),
      producer: address.from_verification_key(stranger_key()),
    },
  )
}

test mutation_fail_buyer() fail {
  contribute_with_mutation(
    InvoiceDatum { ..contributed(), buyer: VerificationKey(stranger_key()) },
  )
}

test mutation_fail_invoice_amount() fail {
  contribute_with_mutation(
    InvoiceDatum { ..contributed(), invoice_amount: invoice * 2 },
  )
}

test mutation_fail_financing_amount() fail {
  contribute_with_mutation(
    InvoiceDatum { ..contributed(), financing_amount: target + 1 },
  )
}

test mutation_fail_deadline() fail {
  contribute_with_mutation(
    InvoiceDatum { ..contributed(), funding_deadline: deadline * 10 },
  )
}

test mutation_fail_due_date() fail {
  contribute_with_mutation(InvoiceDatum { ..contributed(), due_date: 99 })
}

test mutation_fail_invoice_hash() fail {
  contribute_with_mutation(
    InvoiceDatum {
      ..contributed(),
      invoice_hash: bytearray.replicate(32, 0x11),
    },
  )
}

test mutation_fail_delivery_hash() fail {
  contribute_with_mutation(
    InvoiceDatum {
      ..contributed(),
      delivery_hash: bytearray.replicate(32, 0x11),
    },
  )
}

test mutation_fail_status_jump() fail {
  contribute_with_mutation(InvoiceDatum { ..contributed(), status: Funded })
}

// ======================================================================= //
// DISBURSE
// ======================================================================= //

fn producer_payment(q: Int) -> transaction.Output {
  wallet_output(producer_addr(), sum([ada(min_ada), tusd_of(tusd(), q)]))
}

fn disburse_tx(
  d_in: InvoiceDatum,
  q_in: Int,
  pay: transaction.Output,
) -> Transaction {
  tx(
    [op_input(d_in, q_in)],
    [op_output(funded(), q_in - target), pay],
    assets.zero,
    interval.everything,
    [],
  )
}

test disburse_ok() {
  run(
    open_with(target),
    Disburse,
    disburse_tx(open_with(target), target, producer_payment(target)),
  )
}

test disburse_ok_after_deadline_by_anyone() {
  let t = disburse_tx(open_with(target), target, producer_payment(target))
  run(open_with(target), Disburse, Transaction { ..t, validity_range: late() })
}

test disburse_fail_target_incomplete() fail {
  let q = target - 1
  let t = tx(
    [op_input(open_with(q), q)],
    [op_output(funded(), 0), producer_payment(q)],
    assets.zero,
    interval.everything,
    [],
  )
  run(open_with(q), Disburse, t)
}

test disburse_fail_twice() fail {
  // the operation is already Funded: a second disbursement is rejected
  run(
    funded(),
    Disburse,
    disburse_tx(funded(), target, producer_payment(target)),
  )
}

test disburse_fail_to_other_address() fail {
  run(
    open_with(target),
    Disburse,
    disburse_tx(
      open_with(target),
      target,
      wallet_output(
        address.from_verification_key(stranger_key()),
        sum([ada(min_ada), tusd_of(tusd(), target)]),
      ),
    ),
  )
}

test disburse_fail_producer_paid_less() fail {
  run(
    open_with(target),
    Disburse,
    disburse_tx(open_with(target), target, producer_payment(target - 1)),
  )
}

test disburse_fail_producer_paid_in_fake_tusd() fail {
  run(
    open_with(target),
    Disburse,
    disburse_tx(
      open_with(target),
      target,
      wallet_output(
        producer_addr(),
        sum([ada(min_ada), tusd_of(fake_tusd(), target)]),
      ),
    ),
  )
}

test disburse_fail_leaves_funds_in_script() fail {
  // pays the producer but the continuing output keeps the investors' tUSD
  let t = tx(
    [op_input(open_with(target), target)],
    [op_output(funded(), target), producer_payment(target)],
    assets.zero,
    interval.everything,
    [],
  )
  run(open_with(target), Disburse, t)
}

test disburse_fail_takes_more_than_financed() fail {
  let t = tx(
    [op_input(open_with(target), target + 100)],
    [op_output(funded(), 0), producer_payment(target + 100)],
    assets.zero,
    interval.everything,
    [],
  )
  run(open_with(target), Disburse, t)
}

// ======================================================================= //
// REPAY
// ======================================================================= //

fn repay_tx(
  d_in: InvoiceDatum,
  q_in: Int,
  paid: Int,
  signers: List<ByteArray>,
  v: interval.Interval,
) -> Transaction {
  op_tx(d_in, q_in, repaid(), q_in + paid, assets.zero, v, signers)
}

test repay_ok() {
  run(funded(), Repay, repay_tx(funded(), 0, invoice, [buyer_key()], on_time()))
}

test repay_ok_when_late() {
  run(funded(), Repay, repay_tx(funded(), 0, invoice, [buyer_key()], late()))
}

test repay_fail_less_than_invoice() fail {
  run(
    funded(),
    Repay,
    repay_tx(funded(), 0, invoice - 1, [buyer_key()], on_time()),
  )
}

test repay_fail_more_than_invoice() fail {
  run(
    funded(),
    Repay,
    repay_tx(funded(), 0, invoice + 1, [buyer_key()], on_time()),
  )
}

test repay_fail_twice() fail {
  run(
    repaid(),
    Repay,
    repay_tx(repaid(), invoice, invoice, [buyer_key()], on_time()),
  )
}

test repay_fail_not_signed_by_buyer() fail {
  run(
    funded(),
    Repay,
    repay_tx(funded(), 0, invoice, [stranger_key()], on_time()),
  )
}

test repay_fail_with_fake_tusd() fail {
  let t = tx(
    [op_input(funded(), 0)],
    [
      op_output_with(
        repaid(),
        sum([ada(min_ada), own_token(nft(), 1), tusd_of(fake_tusd(), invoice)]),
      ),
    ],
    assets.zero,
    on_time(),
    [buyer_key()],
  )
  run(funded(), Repay, t)
}

test repay_fail_before_funding() fail {
  run(
    open_with(target),
    Repay,
    op_tx(
      open_with(target),
      target,
      repaid(),
      target + invoice,
      assets.zero,
      on_time(),
      [buyer_key()],
    ),
  )
}

// ======================================================================= //
// CLAIM
// ======================================================================= //

fn claim_tx(
  d_in: InvoiceDatum,
  funds: Int,
  k: Int,
  payout_taken: Int,
  d_out: InvoiceDatum,
) -> Transaction {
  op_tx(
    d_in,
    funds,
    d_out,
    funds - payout_taken,
    own_token(share(), -k),
    on_time(),
    [],
  )
}

fn payout1() -> Int {
  engine.share_of(invoice, 3_000_000_000, target)
}

test claim_ok_partial() {
  let k = 3_000_000_000
  run(
    repaid(),
    Claim,
    claim_tx(
      repaid(),
      invoice,
      k,
      payout1(),
      InvoiceDatum { ..repaid(), tokens_remaining: target - k },
    ),
  )
}

test claim_fail_takes_one_unit_more() fail {
  let k = 3_000_000_000
  run(
    repaid(),
    Claim,
    claim_tx(
      repaid(),
      invoice,
      k,
      payout1() + 1,
      InvoiceDatum { ..repaid(), tokens_remaining: target - k },
    ),
  )
}

test claim_fail_without_burning_tokens() fail {
  // k = 0: nothing burned, nothing may leave
  run(repaid(), Claim, claim_tx(repaid(), invoice, 0, 1, repaid()))
}

test claim_fail_withdraw_everything_without_burning() fail {
  let t = op_tx(repaid(), invoice, repaid(), 0, assets.zero, on_time(), [])
  run(repaid(), Claim, t)
}

test claim_fail_burns_more_than_outstanding() fail {
  let d = InvoiceDatum { ..repaid(), tokens_remaining: 3_000_000_000 }
  run(d, Claim, claim_tx(d, invoice, 6_000_000_000, invoice, d))
}

test claim_fail_before_repayment() fail {
  let k = 3_000_000_000
  run(
    funded(),
    Claim,
    claim_tx(
      funded(),
      invoice,
      k,
      payout1(),
      InvoiceDatum { ..funded(), tokens_remaining: target - k },
    ),
  )
}

test claim_fail_datum_tokens_not_decremented() fail {
  let k = 3_000_000_000
  run(repaid(), Claim, claim_tx(repaid(), invoice, k, payout1(), repaid()))
}

test claim_fail_last_holder_does_not_burn_nft() fail {
  let d = InvoiceDatum { ..repaid(), tokens_remaining: 3_000_000_000 }
  let t = tx(
    [op_input(d, 3_529_411_766)],
    [],
    own_token(share(), -3_000_000_000),
    on_time(),
    [],
  )
  run(d, Claim, t)
}

test claim_ok_last_holder_takes_rest_and_closes() {
  let d = InvoiceDatum { ..repaid(), tokens_remaining: 3_000_000_000 }
  let t = tx(
    [op_input(d, 3_529_411_766)],
    [],
    sum([own_token(share(), -3_000_000_000), own_token(nft(), -1)]),
    on_time(),
    [],
  )
  run(d, Claim, t)
}

test claim_fail_last_holder_closing_with_extra_burn() fail {
  let d = InvoiceDatum { ..repaid(), tokens_remaining: 3_000_000_000 }
  let t = tx(
    [op_input(d, 3_529_411_766)],
    [],
    sum(
      [
        own_token(share(), -3_000_000_000),
        own_token(nft(), -1),
        own_token(other_nft(), -1),
      ],
    ),
    on_time(),
    [],
  )
  run(d, Claim, t)
}

// ======================================================================= //
// REFUND
// ======================================================================= //

fn refund_partial_tx(k: Int, out_q: Int, v: interval.Interval) -> Transaction {
  op_tx(
    open_with(5_500_000_000),
    5_500_000_000,
    open_with(5_500_000_000 - k),
    out_q,
    own_token(share(), -k),
    v,
    [],
  )
}

test refund_ok_partial() {
  run(
    open_with(5_500_000_000),
    Refund,
    refund_partial_tx(3_000_000_000, 2_500_000_000, late()),
  )
}

test refund_ok_last_closes_operation() {
  let d = open_with(3_000_000_000)
  let t = tx(
    [op_input(d, 3_000_000_000)],
    [],
    sum([own_token(share(), -3_000_000_000), own_token(nft(), -1)]),
    late(),
    [],
  )
  run(d, Refund, t)
}

test refund_fail_before_deadline() fail {
  run(
    open_with(5_500_000_000),
    Refund,
    refund_partial_tx(3_000_000_000, 2_500_000_000, on_time()),
  )
}

test refund_fail_straddling_deadline() fail {
  run(
    open_with(5_500_000_000),
    Refund,
    refund_partial_tx(3_000_000_000, 2_500_000_000, straddling()),
  )
}

test refund_fail_when_target_complete() fail {
  let d = open_with(target)
  let t = op_tx(
    d,
    target,
    open_with(target - 1_000),
    target - 1_000,
    own_token(share(), -1_000),
    late(),
    [],
  )
  run(d, Refund, t)
}

test refund_fail_takes_more_than_contribution() fail {
  run(
    open_with(5_500_000_000),
    Refund,
    refund_partial_tx(3_000_000_000, 2_499_999_999, late()),
  )
}

test refund_fail_without_burning() fail {
  run(
    open_with(5_500_000_000),
    Refund,
    op_tx(
      open_with(5_500_000_000),
      5_500_000_000,
      open_with(5_500_000_000),
      2_500_000_000,
      assets.zero,
      late(),
      [],
    ),
  )
}

test refund_fail_when_not_open() fail {
  let d = InvoiceDatum { ..funded(), total_contributed: 1 }
  run(d, Refund, refund_partial_tx(1_000, 5_500_000_000 - 1_000, late()))
}

// ======================================================================= //
// CANCEL
// ======================================================================= //

fn cancel_tx(d: InvoiceDatum, signers: List<ByteArray>) -> Transaction {
  tx([op_input(d, 0)], [], own_token(nft(), -1), on_time(), signers)
}

test cancel_ok_pending() {
  run(pending(), Cancel, cancel_tx(pending(), [producer_key()]))
}

test cancel_ok_open_without_contributions() {
  run(open_with(0), Cancel, cancel_tx(open_with(0), [producer_key()]))
}

test cancel_fail_with_contributions() fail {
  run(open_with(1), Cancel, cancel_tx(open_with(1), [producer_key()]))
}

test cancel_fail_not_producer() fail {
  run(pending(), Cancel, cancel_tx(pending(), [stranger_key(), buyer_key()]))
}

test cancel_fail_without_burning_nft() fail {
  let t = tx(
    [op_input(pending(), 0)],
    [],
    assets.zero,
    on_time(),
    [producer_key()],
  )
  run(pending(), Cancel, t)
}

test cancel_fail_after_funded() fail {
  run(funded(), Cancel, cancel_tx(funded(), [producer_key()]))
}

// ======================================================================= //
// VALUE-INTEGRITY ATTACKS (foreign tokens, fake NFT, double satisfaction)
// ======================================================================= //

fn contribute_with_output_value(
  out_value: assets.Assets,
  in_value: assets.Assets,
) -> Bool {
  let x = 3_000_000_000
  let t = tx(
    [op_input_with(open_with(0), in_value)],
    [op_output_with(after_contribution(0, x), out_value)],
    own_token(share(), x),
    on_time(),
    [],
  )
  run(open_with(0), Contribute, t)
}

test value_baseline_ok() {
  contribute_with_output_value(sum([op_value(3_000_000_000)]), op_value(0))
}

test value_foreign_tokens_already_present_are_preserved() {
  contribute_with_output_value(
    sum([op_value(3_000_000_000), junk(7)]),
    sum([op_value(0), junk(7)]),
  )
}

test value_fail_adding_foreign_tokens() fail {
  contribute_with_output_value(
    sum([op_value(3_000_000_000), junk(7)]),
    op_value(0),
  )
}

test value_fail_removing_foreign_tokens() fail {
  contribute_with_output_value(
    op_value(3_000_000_000),
    sum([op_value(0), junk(7)]),
  )
}

test value_fail_swapping_tusd_for_foreign_tokens() fail {
  // the output keeps the same number of "tokens" but not the right ones
  contribute_with_output_value(
    sum([op_value(0), junk(3_000_000_000)]),
    op_value(0),
  )
}

test value_fail_draining_ada() fail {
  contribute_with_output_value(
    sum([ada(min_ada - 1), own_token(nft(), 1), tusd_of(tusd(), 3_000_000_000)]),
    op_value(0),
  )
}

test value_fail_participation_tokens_parked_in_script() fail {
  contribute_with_output_value(
    sum([op_value(3_000_000_000), own_token(share(), 1)]),
    op_value(0),
  )
}

test value_fail_state_nft_replaced_by_fake() fail {
  let fake_nft_policy = bytearray.replicate(28, 0x55)
  contribute_with_output_value(
    sum(
      [
        ada(min_ada),
        assets.from_asset(fake_nft_policy, nft(), 1),
        tusd_of(tusd(), 3_000_000_000),
      ],
    ),
    op_value(0),
  )
}

test value_fail_state_nft_removed() fail {
  contribute_with_output_value(
    sum([ada(min_ada), tusd_of(tusd(), 3_000_000_000)]),
    op_value(0),
  )
}

test fake_nft_fail_input_with_foreign_policy_nft() fail {
  let fake_nft_policy = bytearray.replicate(28, 0x55)
  let fake_value = sum(
    [
      ada(min_ada),
      assets.from_asset(fake_nft_policy, nft(), 1),
      tusd_of(tusd(), 0),
    ],
  )
  let x = 3_000_000_000
  let t = tx(
    [op_input_with(open_with(0), fake_value)],
    [op_output_with(after_contribution(0, x), fake_value)],
    own_token(share(), x),
    on_time(),
    [],
  )
  run(open_with(0), Contribute, t)
}

test fake_nft_fail_participation_token_posing_as_nft() fail {
  // a UTxO whose only own-policy token is one SHR- token must never be a
  // valid operation, otherwise anyone could forge a datum with 1 share
  let posing = sum(
    [ada(min_ada), own_token(share(), 1), tusd_of(tusd(), 1_000_000)],
  )
  let d = repaid()
  let t = tx(
    [op_input_with(d, posing)],
    [],
    own_token(share(), -1),
    on_time(),
    [],
  )
  run(d, Claim, t)
}

test double_satisfaction_single_op_baseline_ok() {
  run(
    open_with(target),
    Disburse,
    disburse_tx(open_with(target), target, producer_payment(target)),
  )
}

test double_satisfaction_fail_two_operations_one_payment() fail {
  // Two operations of the same producer are disbursed in ONE transaction that
  // pays the producer a single time. Each spend validator sees a payment that
  // would satisfy it on its own; the one-script-input rule rejects it.
  let t = tx(
    [
      op_input(open_with(target), target),
      other_op_input(open_with(target), target),
    ],
    [
      op_output(funded(), 0),
      op_output_with(funded(), sum([ada(min_ada), own_token(other_nft(), 1)])),
      producer_payment(target),
    ],
    assets.zero,
    interval.everything,
    [],
  )
  run(open_with(target), Disburse, t)
}

test double_satisfaction_fail_two_repayments_one_deposit() fail {
  let t = tx(
    [op_input(funded(), 0), other_op_input(funded(), 0)],
    [
      op_output(repaid(), invoice),
      op_output_with(repaid(), sum([ada(min_ada), own_token(other_nft(), 1)])),
    ],
    assets.zero,
    on_time(),
    [buyer_key()],
  )
  run(funded(), Repay, t)
}

// ======================================================================= //
// MINT HANDLER: Operate
// ======================================================================= //

test operate_ok_with_script_input() {
  let x = 3_000_000_000
  let t = contribute_tx(
    open_with(0),
    0,
    x,
    x,
    after_contribution(0, x),
    on_time(),
  )
  engine.check_mint(verifier(), Operate, own_hash(), t)
}

test operate_fail_without_script_input() fail {
  let t = tx([seed_input()], [], own_token(share(), 1_000), on_time(), [])
  engine.check_mint(verifier(), Operate, own_hash(), t)
}

// ======================================================================= //
// NAMES
// ======================================================================= //

test names_are_distinct_32_byte_prefixed() {
  bytearray.length(nft()) == 32 && bytearray.length(share()) == 32 && nft() != share() && bytearray.starts_with(
    nft(),
    "INV-",
  ) && bytearray.starts_with(share(), "SHR-") && other_nft() != nft() && engine.nft_name_for(
    other_seed(),
  ) == other_nft()
}

// ======================================================================= //
// FULL LIFECYCLE (GreenMed / PharmaLab demo amounts) AND PAYOUT ARITHMETIC
// ======================================================================= //

test payout_arithmetic_is_exact_and_conservative() {
  let p1 = engine.share_of(invoice, 3_000_000_000, target)
  let funds2 = invoice - p1
  let p2 = engine.share_of(funds2, 2_500_000_000, target - 3_000_000_000)
  let rest = funds2 - p2
  // floor never over-pays; the last holder takes the remainder
  p1 == 3_529_411_764 && p2 == 2_941_176_470 && rest == 3_529_411_766 && p1 + p2 + rest == invoice
}

test full_flow_create_to_close() {
  let x1 = 3_000_000_000
  let x2 = 2_500_000_000
  let x3 = 3_000_000_000
  // 1. create (producer + verifier)
  let created = mint_create(create_tx())
  // 2. accept (buyer)
  let accepted = run(pending(), Accept, accept_tx([buyer_key()], on_time()))
  // 3. three investors
  let c1 = run(
    open_with(0),
    Contribute,
    contribute_tx(open_with(0), 0, x1, x1, open_with(x1), on_time()),
  )
  let c2 = run(
    open_with(x1),
    Contribute,
    contribute_tx(open_with(x1), x1, x2, x2, open_with(x1 + x2), on_time()),
  )
  let c3 = run(
    open_with(x1 + x2),
    Contribute,
    contribute_tx(
      open_with(x1 + x2),
      x1 + x2,
      x3,
      x3,
      open_with(target),
      on_time(),
    ),
  )
  // 4. anyone disburses to the producer
  let disbursed = run(
    open_with(target),
    Disburse,
    disburse_tx(open_with(target), target, producer_payment(target)),
  )
  // 5. buyer repays the full invoice
  let repay = run(
    funded(),
    Repay,
    repay_tx(funded(), 0, invoice, [buyer_key()], on_time()),
  )
  // 6. holders claim; the last one closes the operation
  let p1 = engine.share_of(invoice, x1, target)
  let claim1 = run(
    repaid(),
    Claim,
    claim_tx(
      repaid(),
      invoice,
      x1,
      p1,
      InvoiceDatum { ..repaid(), tokens_remaining: target - x1 },
    ),
  )
  let funds2 = invoice - p1
  let d2 = InvoiceDatum { ..repaid(), tokens_remaining: target - x1 }
  let p2 = engine.share_of(funds2, x2, target - x1)
  let claim2 = run(
    d2,
    Claim,
    claim_tx(
      d2,
      funds2,
      x2,
      p2,
      InvoiceDatum { ..repaid(), tokens_remaining: x3 },
    ),
  )
  let funds3 = funds2 - p2
  let d3 = InvoiceDatum { ..repaid(), tokens_remaining: x3 }
  let claim3 = run(
    d3,
    Claim,
    tx(
      [op_input(d3, funds3)],
      [],
      sum([own_token(share(), -x3), own_token(nft(), -1)]),
      on_time(),
      [],
    ),
  )
  created && accepted && c1 && c2 && c3 && disbursed && repay && claim1 && claim2 && claim3 && p1 + p2 + funds3 == invoice
}

test full_flow_refund_when_target_missed() {
  let x1 = 3_000_000_000
  let x2 = 2_500_000_000
  // two investors contribute, the deadline passes without reaching 8,500
  let r1 = run(
    open_with(x1 + x2),
    Refund,
    op_tx(
      open_with(x1 + x2),
      x1 + x2,
      open_with(x2),
      x2,
      own_token(share(), -x1),
      late(),
      [],
    ),
  )
  let d = open_with(x2)
  let r2 = run(
    d,
    Refund,
    tx(
      [op_input(d, x2)],
      [],
      sum([own_token(share(), -x2), own_token(nft(), -1)]),
      late(),
      [],
    ),
  )
  r1 && r2
}

test status_is_distinct() {
  PendingAcceptance != Open && Open != Funded && Funded != Repaid
}

test datum_inline_roundtrip() {
  let d = pending()
  let o = op_output(d, 0)
  o.datum == InlineDatum(d)
}

// ======================================================================= //
// ISOLATING TESTS (found by mutation testing: each test below fails only
// because of ONE specific rule; relaxing that rule makes it pass)
// ======================================================================= //

test iso_one_script_input_fail_extra_script_input_alone() fail {
  // A valid single-operation disbursement plus an unrelated second script
  // input that adds no output and no mint: only the one-input rule blocks it.
  let t = disburse_tx(open_with(target), target, producer_payment(target))
  run(
    open_with(target),
    Disburse,
    Transaction {
      ..t,
      inputs: [
        op_input(open_with(target), target),
        other_op_input(pending(), 0),
      ],
    },
  )
}

test iso_nft_prefix_fail_share_token_posing_as_nft() fail {
  // A UTxO whose only own-policy token is ONE share token, with an attacker
  // chosen datum (producer = attacker, nothing contributed), would let the
  // attacker burn it through `Cancel`, desynchronising the supply of the
  // operation the token belongs to. Only the INV- prefix check blocks it.
  let posing = sum([ada(min_ada), own_token(share(), 1)])
  let d = InvoiceDatum { ..pending(), producer: producer_addr() }
  let t = tx(
    [op_input_with(d, posing)],
    [],
    own_token(share(), -1),
    on_time(),
    [producer_key()],
  )
  run(d, Cancel, t)
}

test iso_contribute_fail_negative_amount_is_an_early_refund() fail {
  // Burning shares through `Contribute` (negative mint) with a matching
  // withdrawal would refund before the deadline. Only `x > 0` blocks it.
  run(
    open_with(1_000),
    Contribute,
    op_tx(
      open_with(1_000),
      1_000,
      open_with(0),
      0,
      own_token(share(), -1_000),
      on_time(),
      [],
    ),
  )
}

test iso_contribute_fail_while_pending() fail {
  let x = 1_000_000
  run(
    pending(),
    Contribute,
    op_tx(
      pending(),
      0,
      InvoiceDatum { ..pending(), total_contributed: x, tokens_remaining: x },
      x,
      own_token(share(), x),
      on_time(),
      [],
    ),
  )
}

test iso_next_state_fail_continuing_output_with_foreign_stake_key() fail {
  // Same payment credential, different stake credential: would let an
  // attacker redirect the staking rewards of the locked ADA.
  let t = accept_tx([buyer_key()], on_time())
  let hijacked = Output {
    address: Address {
      payment_credential: Script(own_hash()),
      stake_credential: Some(Inline(VerificationKey(stranger_key()))),
    },
    value: op_value(0),
    datum: InlineDatum(base(Open)),
    reference_script: None,
  }
  run(pending(), Accept, Transaction { ..t, outputs: [hijacked] })
}

test iso_disburse_fail_target_not_reached_but_funds_present() fail {
  // 1 unit short of the target while the UTxO holds the full amount (e.g. a
  // donation). Only `total_contributed == financing_amount` blocks it.
  let d = open_with(target - 1)
  let t = tx(
    [op_input(d, target)],
    [
      op_output(InvoiceDatum { ..d, status: Funded }, 0),
      producer_payment(target),
    ],
    assets.zero,
    interval.everything,
    [],
  )
  run(d, Disburse, t)
}

test iso_claim_fail_negative_burn_mints_shares_for_a_deposit() fail {
  let k = -1_000
  let p = engine.share_of(invoice, k, target)
  run(
    repaid(),
    Claim,
    claim_tx(
      repaid(),
      invoice,
      k,
      p,
      InvoiceDatum { ..repaid(), tokens_remaining: target - k },
    ),
  )
}

test iso_claim_fail_burns_more_than_outstanding_with_empty_funds() fail {
  let d = InvoiceDatum { ..repaid(), tokens_remaining: 3_000_000_000 }
  run(
    d,
    Claim,
    claim_tx(
      d,
      0,
      6_000_000_000,
      0,
      InvoiceDatum { ..d, tokens_remaining: -3_000_000_000 },
    ),
  )
}

test iso_refund_fail_when_funded() fail {
  let d = InvoiceDatum {
    ..funded(),
    total_contributed: 5_500_000_000,
    tokens_remaining: 5_500_000_000,
  }
  let t = op_tx(
    d,
    5_500_000_000,
    InvoiceDatum {
      ..d,
      total_contributed: 2_500_000_000,
      tokens_remaining: 2_500_000_000,
    },
    2_500_000_000,
    own_token(share(), -3_000_000_000),
    late(),
    [],
  )
  run(d, Refund, t)
}

/// Cross-language vector: the TypeScript `nftNameFor` (off-chain/src/contract.test.ts)
/// asserts the same name for the same seed. Keeps both sides from drifting.
test nft_name_matches_offchain_vector() {
  let seed = OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: 1,
  }
  engine.nft_name_for(seed) == #"494e562d428b4cef4d1d1818057377c3f146d8deffeded0fed29782949bdee74"
}
