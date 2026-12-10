# InvoiceFi protocol specification

Implementation-independent description of the on-chain protocol. The Aiken code in `on-chain/lib/invoicefi/engine.ak` is one implementation of this document; the tests in `engine.test.ak` encode every rule below.

> Test token and demo data only. Not audited.

## 1. Purpose

An investor pool advances cash to a **producer** against an invoice for goods that were **already delivered and accepted by the buyer**. The buyer repays the full invoice amount to the contract; investors split it pro rata. The difference between the financed amount and the invoice amount is the investors' yield.

## 2. Participants

| Role | Authority |
|---|---|
| **Verifier** | Fixed per deployment (script parameter). Must co-sign the creation of every operation: attests that producer and buyer are authorized companies. |
| **Producer** | Creates the operation (with the verifier), receives the financed amount, may cancel an operation without contributions. |
| **Buyer** | Acknowledges the delivery (`Accept`) and repays (`Repay`). |
| **Investor / holder** | Anyone. Contributes tUSD, receives participation tokens, claims or refunds by burning them. |

Authorizers are *credentials* (a key or a script) following the ContractsLibrary authorization convention: a key is satisfied by a signature, a script by a withdraw-zero in the same transaction.

## 3. Assets

- **tUSD**: test stablecoin, 6 decimals, open minting policy (tests only). Its policy id is a script parameter. ADA only pays fees and min-UTxO.
- **State NFT** `INV-` ‖ `suffix`: one per operation, held by the operation UTxO.
- **Participation token** `SHR-` ‖ `suffix`: one unit per tUSD base unit contributed.
- `suffix` = first 28 bytes of `blake2b_256(seed_tx_id ‖ seed_output_index as one byte)`, where *seed* is a UTxO spent at creation. Both assets are minted under the validator's own policy (policy id = script hash = address hash).

## 4. State

```
InvoiceDatum {
  producer: Address,          buyer: Credential,
  invoice_amount: Int,        financing_amount: Int,     -- 0 < financing < invoice
  total_contributed: Int,     tokens_remaining: Int,     -- minted - burned
  funding_deadline: POSIX ms, due_date: POSIX ms,        -- funding_deadline < due_date
  invoice_hash: 32 bytes,     delivery_hash: 32 bytes,   -- SHA-256, computed off-chain
  status: PendingAcceptance | Open | Funded | Repaid
}
```

```
        Create            Accept             Contribute* (until target)
   ∅ ─────────► PendingAcceptance ───► Open ───────────────────────┐
                    │  Cancel            │ │ Cancel (0 contributed) │
                    ▼                    │ │ Refund (after deadline,│
                  closed ◄───────────────┘ │  target missed)        │
                                           │                        ▼
                                           │     Disburse (anyone, target met)
                                           ▼                        │
                                        closed ◄── (last refund)    ▼
                                                                  Funded
                                                                    │ Repay (buyer, exact invoice_amount, late OK)
                                                                    ▼
                                                                  Repaid ── Claim* ──► closed (last claim)
```

## 5. Transitions

All time conditions use the transaction validity interval: "before the deadline" means the whole interval is strictly before `funding_deadline`; "after" means strictly after. An interval straddling the deadline satisfies neither.

| Action | Who | Preconditions | Effects (continuing UTxO unless stated) |
|---|---|---|---|
| **Create** | Producer **and** verifier | seed UTxO spent; valid initial datum (see §4 and `contributed = 0`) | Mints exactly one state NFT to the fixed script address with `PendingAcceptance`. |
| **Accept** | Buyer | `PendingAcceptance`, before deadline | → `Open`. No value change. |
| **Contribute** | Anyone | `Open`, before deadline, `0 < x`, `contributed + x ≤ financing` | Mints exactly `x` participation tokens; tUSD balance **+x**; `contributed += x`, `tokens_remaining += x`. |
| **Disburse** | Anyone | `Open`, `contributed = financing` (no time condition) | An output to `producer` holds ≥ `financing` tUSD; script tUSD **−financing**; → `Funded`. |
| **Repay** | Buyer | `Funded` (late allowed) | tUSD balance **+invoice_amount** exactly; → `Repaid`. |
| **Claim** | Holder | `Repaid`, burn `k` tokens, `0 < k ≤ tokens_remaining` | Pays `⌊funds · k / tokens_remaining⌋` where `funds` = tUSD in the UTxO; `tokens_remaining −= k`. If `k = tokens_remaining`: burns the NFT too, takes everything left, operation closed. |
| **Refund** | Holder | `Open`, after deadline, `contributed < financing`, burn `k` | Same payout formula; `contributed −= k`, `tokens_remaining −= k`; the last refund closes the operation. |
| **Cancel** | Producer | `PendingAcceptance` or `Open`, `contributed = 0` | Burns the NFT; closes the operation. |

## 6. Invariants (enforced on-chain)

1. **Exact value movement.** A continuing output changes the tUSD balance by exactly the amount in the table, keeps the NFT, never decreases ADA and leaves every other token untouched. Tokens cannot be added, removed or swapped.
2. **One operation per transaction.** Exactly one UTxO of the script is spent, so a single payment can never satisfy two operations (double satisfaction).
3. **Mint discipline.** The whole mint field of the policy must equal what the action permits; participation tokens can only be minted or burned while the spend validator runs.
4. **Authentic state.** An operation UTxO holds exactly one token of the script's policy, with the `INV-` prefix. Only `Create` can mint it, after validating the initial datum and both signatures. A UTxO without it is unspendable.
5. **Immutable terms.** Every field except `status`, `total_contributed` and `tokens_remaining` is identical across transitions; each transition fixes exactly which of those three change.
6. **Integer arithmetic only.** Floor division; the last holder receives the remainder, so no value is created or left behind.
7. **Complete target ⇒ no refund.** `Refund` requires `contributed < financing`; a complete operation can only be disbursed.

## 7. Threat model and assumptions

- The contract **does not force the buyer to pay**. A `Funded` operation whose buyer never repays stays locked, and investors have no on-chain recourse. Recovery is a legal matter outside the protocol.
- The contract **cannot detect that the same invoice is registered twice** (different hashes, same real invoice, or two operations of one document). The verifier is responsible for that check before co-signing.
- The on-chain signature **does not replace the legal assignment** of the receivable.
- The verifier is trusted for the *content* of what it co-signs. A malicious or compromised verifier can authorize a fake operation (see README, "Limits").
- Concurrent contributions to the same operation compete for one UTxO; the loser fails and retries. There is no batching.
- Participation tokens are ordinary native tokens: whoever holds them can claim. Loss of keys is loss of the claim.
- Amounts are tUSD base units (10,000 tUSD = `10_000_000_000`).
- Not audited.
