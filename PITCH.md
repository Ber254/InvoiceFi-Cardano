# InvoiceFi — pitch draft

> Draft for the hackathon pitch. Export to PDF after the 13th. No market figures are quoted here: any sizing must be sourced and added by the team before presenting.

## One line

Cash today for invoices already delivered and accepted, funded by investors who split the repayment pro rata, enforced on Cardano.

## Problem

Producers deliver goods and wait 60-90 days to be paid. Small producers cannot easily access factoring, and small investors cannot take a share of one specific receivable with transparent rules.

## Solution

Each invoice becomes an on-chain operation with a fixed state machine: registered with a verifier's co-signature, accepted by the buyer, funded by investors in 1:1 participation tokens, paid out to the producer, repaid by the buyer, claimed pro rata. Amounts, deadlines and payouts are enforced by the validator; nobody can redirect funds.

## Demo

GreenMed (producer) invoices PharmaLab (buyer) for 10,000. Financing 8,500, funded by three investors (3,000 / 2,500 / 3,000). The buyer repays 10,000 and investors claim 3,529.41 / 2,941.18 / 3,529.41. Fictional data. `just demo` replays it.

## Business model (not implemented)

- A **fee per operation**, charged to the producer on disbursement (a percentage of the financing, to be set).
- Optionally a small fee on investor claims.
- The verifier could be paid per verified invoice out of that fee.

The contract does not implement any fee today: this is the proposed model.

## Why it could be profitable

- **Unit economics are simple:** revenue scales with financed volume; the protocol has no per-operation infrastructure beyond verification.
- **Spread is shared by design:** in the demo the discount is 1,500 on 8,500 (about 17.6% gross over the term); a fee would be carved out of that spread, so the investor's net return depends on the fee chosen and on repayment risk.
- **Verification is the scarce service:** the verifier's checks are what make a receivable investable; that is where trust and pricing power concentrate.
- Costs: verification labour, legal structuring, buyer onboarding. Profitability depends on volume and on default rates, which we have not measured.

## Risks we state openly

- The contract cannot force the buyer to pay.
- It cannot prevent double registration of the same invoice: the verifier must.
- The signature does not replace the legal assignment of the receivable.
- Not audited; testnet only.

## Next steps

Legal assignment of the receivable, buyer onboarding, multisig verifier, a real stable asset instead of the test tUSD, an audit.
