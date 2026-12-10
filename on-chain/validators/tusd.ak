use cardano/assets.{PolicyId}
use cardano/transaction.{Transaction}

/// tUSD: test-only stablecoin with an OPEN minting policy. Anyone can mint any
/// amount, which is what the demo faucet needs. It has no value and MUST NOT
/// be used outside testnets. 6 decimals; asset name "tUSD".
validator tusd {
  mint(_redeemer: Data, _policy_id: PolicyId, _tx: Transaction) {
    True
  }

  else(_) {
    fail
  }
}
