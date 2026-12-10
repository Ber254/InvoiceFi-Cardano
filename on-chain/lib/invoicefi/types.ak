//// InvoiceFi on-chain types.
////
//// One invoice-financing operation = one UTxO at the (single, fixed) `invoice`
//// script address, identified by a state NFT (`INV-…`) and financed with
//// participation tokens (`SHR-…`), both minted under the script's own policy.

use cardano/address.{Address, Credential}
use cardano/transaction.{OutputReference}

/// Asset name of the test stablecoin (6 decimals). The *policy* is a script
/// parameter; the name is fixed.
pub const tusd_name = "tUSD"

/// Prefix of the state-NFT asset name (followed by 28 bytes of the seed hash).
pub const nft_prefix = "INV-"

/// Prefix of the participation-token asset name (same 28-byte suffix).
pub const share_prefix = "SHR-"

pub const prefix_len = 4

/// Length of the hash suffix: 4 + 28 = 32 bytes, the maximum asset-name size.
pub const suffix_len = 28

/// Required length of the invoice and delivery-note document hashes.
pub const doc_hash_len = 32

pub type Status {
  /// Created by producer + verifier; waiting for the buyer to acknowledge.
  PendingAcceptance
  /// Acknowledged by the buyer; investors can contribute.
  Open
  /// Target reached and the financed amount paid to the producer.
  Funded
  /// The buyer paid the full invoice amount; holders can claim.
  Repaid
}

pub type InvoiceDatum {
  /// Producer's address. Receives the financed amount on `Disburse`.
  /// Its payment credential authorizes `Cancel`.
  producer: Address,
  /// Buyer's credential. Authorizes `Accept` and `Repay`.
  buyer: Credential,
  /// Full invoice amount in tUSD base units (what the buyer repays).
  invoice_amount: Int,
  /// Amount to raise from investors in tUSD base units
  /// (`0 < financing_amount < invoice_amount`).
  financing_amount: Int,
  /// tUSD contributed so far (always equals the tokens minted while `Open`).
  total_contributed: Int,
  /// POSIX ms. Accept/contribute must happen before it; refunds after it.
  funding_deadline: Int,
  /// POSIX ms. Informational: repayment is accepted late (never enforced).
  due_date: Int,
  /// SHA-256 of the invoice document (computed in the browser).
  invoice_hash: ByteArray,
  /// SHA-256 of the delivery note (computed in the browser).
  delivery_hash: ByteArray,
  /// Participation tokens still in circulation (minted minus burned).
  tokens_remaining: Int,
  status: Status,
}

/// Spending redeemer. Amounts are never carried here: they are derived from
/// the transaction's mint field and from the value delta, so there is nothing
/// to lie about.
pub type Action {
  Accept
  Contribute
  Disburse
  Repay
  Claim
  Refund
  Cancel
}

pub type MintAction {
  /// Mint the state NFT. `seed` is a UTxO consumed by the transaction; the
  /// NFT name is derived from it, so it is unique.
  Create { seed: OutputReference }
  /// Participation tokens and NFT burns: only valid while the (single) script
  /// input of the operation is spent, which runs the spend validator.
  Operate
}
