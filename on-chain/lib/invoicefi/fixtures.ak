//// Shared fixtures for the InvoiceFi test-suite (not used by validators).

use aiken/interval.{Interval}
use aiken/primitive/bytearray
use cardano/address.{Address, Credential, VerificationKey}
use cardano/assets.{Assets, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use invoicefi/engine
use invoicefi/types.{InvoiceDatum, PendingAcceptance, Status, tusd_name}

// ------------------------------------------------------------- identities ---

pub fn own_hash() -> PolicyId {
  bytearray.replicate(28, 0x1)
}

pub fn tusd() -> PolicyId {
  bytearray.replicate(28, 0x2)
}

pub fn fake_tusd() -> PolicyId {
  bytearray.replicate(28, 0x9)
}

pub fn verifier_key() -> ByteArray {
  bytearray.replicate(28, 0x3)
}

pub fn producer_key() -> ByteArray {
  bytearray.replicate(28, 0x4)
}

pub fn buyer_key() -> ByteArray {
  bytearray.replicate(28, 0x5)
}

pub fn stranger_key() -> ByteArray {
  bytearray.replicate(28, 0x6)
}

pub fn verifier() -> Credential {
  VerificationKey(verifier_key())
}

pub fn producer_addr() -> Address {
  address.from_verification_key(producer_key())
}

pub fn script_addr() -> Address {
  address.from_script(own_hash())
}

// ---------------------------------------------------------------- amounts ---

pub const invoice: Int = 10_000_000_000

pub const target: Int = 8_500_000_000

pub const min_ada: Int = 2_000_000

pub const deadline: Int = 1_000_000

// ----------------------------------------------------------------- datums ---

pub fn base(status: Status) -> InvoiceDatum {
  InvoiceDatum {
    producer: producer_addr(),
    buyer: VerificationKey(buyer_key()),
    invoice_amount: invoice,
    financing_amount: target,
    total_contributed: 0,
    funding_deadline: deadline,
    due_date: 2_000_000,
    invoice_hash: bytearray.replicate(32, 0xaa),
    delivery_hash: bytearray.replicate(32, 0xbb),
    tokens_remaining: 0,
    status,
  }
}

pub fn pending() -> InvoiceDatum {
  base(PendingAcceptance)
}

pub fn open_with(contributed: Int) -> InvoiceDatum {
  InvoiceDatum {
    ..base(types.Open),
    total_contributed: contributed,
    tokens_remaining: contributed,
  }
}

pub fn funded() -> InvoiceDatum {
  InvoiceDatum { ..open_with(target), status: types.Funded }
}

pub fn repaid() -> InvoiceDatum {
  InvoiceDatum { ..funded(), status: types.Repaid }
}

// ------------------------------------------------------- seeds and names ----

pub fn seed() -> OutputReference {
  OutputReference {
    transaction_id: bytearray.replicate(32, 0xc1),
    output_index: 0,
  }
}

/// A second, unrelated operation (used for cross-operation attacks).
pub fn other_seed() -> OutputReference {
  OutputReference {
    transaction_id: bytearray.replicate(32, 0xc2),
    output_index: 3,
  }
}

pub fn nft() -> ByteArray {
  engine.nft_name_for(seed())
}

pub fn share() -> ByteArray {
  engine.share_name_for(nft())
}

pub fn other_nft() -> ByteArray {
  engine.nft_name_for(other_seed())
}

pub fn other_share() -> ByteArray {
  engine.share_name_for(other_nft())
}

// ---------------------------------------------------------- utxos & values --

pub fn ada(q: Int) -> Assets {
  assets.from_lovelace(q)
}

pub fn tusd_of(policy: PolicyId, q: Int) -> Assets {
  assets.from_asset(policy, tusd_name, q)
}

pub fn own_token(name: ByteArray, q: Int) -> Assets {
  assets.from_asset(own_hash(), name, q)
}

pub fn junk(q: Int) -> Assets {
  assets.from_asset(bytearray.replicate(28, 0x77), "junk", q)
}

pub fn sum(parts: List<Assets>) -> Assets {
  list_foldl(parts, assets.zero)
}

fn list_foldl(parts: List<Assets>, acc: Assets) -> Assets {
  when parts is {
    [] -> acc
    [p, ..rest] -> list_foldl(rest, assets.merge(acc, p))
  }
}

/// Value of an operation UTxO: min-ADA + state NFT + `q` real tUSD.
pub fn op_value(q: Int) -> Assets {
  sum([ada(min_ada), own_token(nft(), 1), tusd_of(tusd(), q)])
}

pub fn op_output_with(d: InvoiceDatum, value: Assets) -> Output {
  Output {
    address: script_addr(),
    value,
    datum: InlineDatum(d),
    reference_script: None,
  }
}

pub fn op_output(d: InvoiceDatum, q: Int) -> Output {
  op_output_with(d, op_value(q))
}

pub fn op_ref() -> OutputReference {
  OutputReference {
    transaction_id: bytearray.replicate(32, 0xd1),
    output_index: 1,
  }
}

pub fn op_input(d: InvoiceDatum, q: Int) -> Input {
  Input { output_reference: op_ref(), output: op_output(d, q) }
}

pub fn op_input_with(d: InvoiceDatum, value: Assets) -> Input {
  Input { output_reference: op_ref(), output: op_output_with(d, value) }
}

/// Another operation's UTxO, spent in the same transaction in the
/// double-satisfaction attack.
pub fn other_op_input(d: InvoiceDatum, q: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: bytearray.replicate(32, 0xd2),
      output_index: 0,
    },
    output: op_output_with(
      d,
      sum([ada(min_ada), own_token(other_nft(), 1), tusd_of(tusd(), q)]),
    ),
  }
}

pub fn wallet_output(addr: Address, value: Assets) -> Output {
  Output { address: addr, value, datum: NoDatum, reference_script: None }
}

pub fn seed_input() -> Input {
  Input {
    output_reference: seed(),
    output: wallet_output(producer_addr(), ada(10_000_000)),
  }
}

// ------------------------------------------------------------ transactions --

pub fn tx(
  inputs: List<Input>,
  outputs: List<Output>,
  mint: Assets,
  validity: Interval,
  signers: List<ByteArray>,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs,
    outputs,
    mint,
    validity_range: validity,
    extra_signatories: signers,
  }
}

/// Valid strictly before the funding deadline.
pub fn on_time() -> Interval {
  interval.between(500_000, 900_000)
}

/// Valid strictly after the funding deadline.
pub fn late() -> Interval {
  interval.after(1_500_000)
}

/// Straddles the deadline: neither "before" nor "after".
pub fn straddling() -> Interval {
  interval.between(900_000, 1_100_000)
}

/// One operation UTxO in, one continuing output out.
pub fn op_tx(
  d_in: InvoiceDatum,
  q_in: Int,
  d_out: InvoiceDatum,
  q_out: Int,
  mint: Assets,
  validity: Interval,
  signers: List<ByteArray>,
) -> Transaction {
  tx([op_input(d_in, q_in)], [op_output(d_out, q_out)], mint, validity, signers)
}
