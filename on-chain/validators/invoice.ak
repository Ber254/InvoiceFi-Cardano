use cardano/address.{Credential}
use cardano/assets.{PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use invoicefi/engine
use invoicefi/types.{Action, InvoiceDatum, MintAction}

/// InvoiceFi: invoice financing for goods that were already delivered and
/// accepted by the buyer. One validator, one fixed address, many operations.
///
/// Parameters:
/// - `tusd_policy`: policy id of the only currency accepted (test tUSD).
/// - `verifier`: credential that must co-sign every operation creation.
///
/// The spend and mint handlers share one script hash, which is therefore both
/// the script address and the policy id of the state NFT and participation
/// tokens.
validator invoice(tusd_policy: PolicyId, verifier: Credential) {
  spend(
    datum: Option<InvoiceDatum>,
    redeemer: Action,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(d) = datum
    engine.check_spend(tusd_policy, d, redeemer, own_ref, tx)
  }

  mint(redeemer: MintAction, policy_id: PolicyId, tx: Transaction) {
    engine.check_mint(verifier, redeemer, policy_id, tx)
  }

  else(_) {
    fail
  }
}
