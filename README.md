# InvoiceFi

Advance cash against invoices for goods **already delivered and accepted by the buyer**, funded by investors, on Cardano.

Built for the Cardano DevX Hackathon (DeFi track). Generated with [cardano-init](https://github.com/input-output-hk/cardano-init) and using [ContractsLibrary](https://github.com/input-output-hk/contracts-library). Testnet only. **Not audited.**

## Team

| Name | Role | Contact |
|---|---|---|
| Bernardo Foco | Solo developer: smart contracts, off-chain library, frontend, product and pitch (built with the help of an AI coding agent) | [@Ber254](https://github.com/Ber254) |

## Project description

A producer that has delivered goods with 60-90 day payment terms carries the cost of financing its customer. InvoiceFi lets several investors fund a verified invoice: the producer is paid today, and when the buyer repays the invoice the investors split the full amount pro rata. The first use case is a licensed medicinal-cannabis producer selling to a laboratory, but nothing in the protocol depends on the industry. All demo data is fictional.

## The problem

- Small producers wait months for payment on invoices for goods the buyer already accepted.
- Traditional factoring is slow, opaque and out of reach for small tickets.
- Investors have no transparent, auditable way to take a small share of one specific receivable.

InvoiceFi makes each receivable an on-chain operation with a fixed state machine, fixed amounts and exact pro-rata payouts that nobody can alter.

## Actors

| Actor | Does |
|---|---|
| Producer (GreenMed) | Registers the invoice, receives the financing |
| Verifier | Checks the documents off chain and co-signs every registration |
| Buyer (PharmaLab) | Accepts the delivery, repays the exact invoice amount |
| Investors | Contribute tUSD, receive participation tokens, claim or refund |

## States

```
 Create (producer + verifier)
        |
        v
 PendingAcceptance --Cancel (producer)--> closed
        | Accept (buyer, before funding deadline)
        v
      Open --Refund (after deadline, target incomplete)--> investors recover their share
        | Disburse (anyone, target complete)
        v
     Funded
        | Repay (buyer, exact invoice amount, may be late)
        v
     Repaid --Claim (token holders, pro rata; the last one closes and burns the NFT)
```

Full rules, invariants and the threat model: [`spec/invoicefi.md`](spec/invoicefi.md).

## Architecture

```
on-chain/    Aiken: one `invoice` validator (spend + mint, one script hash) and an open test `tusd` policy
off-chain/   MeshJS 2: transaction builders for every action, readers, devnet e2e test, demo script
frontend/    Next.js + React + TypeScript + MeshJS, CIP-30 wallets, no backend or database
devnet/      Yaci DevKit lifecycle used by `just test`
blueprint/   CIP-57 blueprint produced by the build
spec/        Protocol specification
```

- A single validator runs the state machine. Its script hash is both the script address and the policy id of the **state NFT** (`INV-…`) and of the **participation tokens** (`SHR-…`, 1:1 with tUSD contributed).
- Parameters: the tUSD policy id and the verifier credential. The verifier is therefore fixed in the script address.
- tUSD (6 decimals) is a **test token with an open mint policy**. ADA is used only for fees and min-UTxO.
- Security checks include exact value deltas on the continuing output, a single script input per transaction, authentic-NFT checks and immutable datum fields. 127 on-chain tests, validated with mutation testing (every one of 40 mutations of the validator conditions is caught).

## Run it

Requirements: [Aiken](https://aiken-lang.org) v1.1.24, Node 22, [just](https://just.systems). Optional: `npm i -g @bloxbean/yaci-devkit` for the devnet tests.

```bash
just build    # on-chain, then off-chain
just test     # Aiken tests, off-chain unit tests, and the end-to-end test on a throwaway Yaci devnet
```

Without Yaci DevKit installed, the end-to-end test skips itself (set `CARDANO_INIT_REQUIRE_DEVNET=1` to make that a failure). The devnet test runs the full lifecycle (mint tUSD, co-signed creation, accept, three contributions, disburse, repay, three claims) and the refund path.

### Frontend against preprod (one command)

```bash
cp frontend/.env.example frontend/.env.local   # set a Blockfrost or Koios key and NEXT_PUBLIC_VERIFIER_KEY_HASH
just frontend                                   # http://localhost:3000
```

Use a CIP-30 wallet (Eternl, Lace, ...) on preprod. The wallet menu has a button for test tUSD. Provider: `NEXT_PUBLIC_BLOCKFROST_API_KEY`, or Koios (token optional; the public endpoint is rate limited). The key ships to the browser: use a dedicated preprod project.

> **Provider note:** Blockfrost announced it stops serving Preprod on 30 Dec 2026. After that date use Koios: leave the Blockfrost variables empty (public endpoint) or set `NEXT_PUBLIC_KOIOS_API_KEY`. The same applies to `.env` for the scripts (`KOIOS_API_KEY`).

### Demo script

```bash
cp .env.example .env    # fill in the provider key and the six wallet mnemonics (local only, never commit)
just addresses          # prints script address and policy ids for VERIFIER_KEY_HASH
just demo               # runs the whole story and saves deployments/<network>.json
```

Story: GreenMed (producer) invoices PharmaLab (buyer) for 10,000; financing 8,500; investors put in 3,000 / 2,500 / 3,000; one verifier. Deadlines are minutes. Pro-rata payout: 3,529.411764 / 2,941.17647 / 3,529.411766 tUSD (the last claimant takes the rounding remainder). On a local devnet (`INDEXER_URL` set) it creates and funds its own wallets.

## Preprod deployment

<!-- PREPROD:START -->
| Item | Value |
|---|---|
| Verifier key hash | `4aedfc7641052100b0e99d8d785e6b529bef158a3354515cae8fe80c` |
| `invoice` script address | [`addr_test1wpgp496xs26hjt8xl2rc4scuuul930nhnxly6s0qasvks2q9atmk0`](https://preprod.cardanoscan.io/address/addr_test1wpgp496xs26hjt8xl2rc4scuuul930nhnxly6s0qasvks2q9atmk0) |
| `invoice` policy id (state NFT and participation tokens) | `501a974682b5792ce6fa878ac31ce73e58be7799be4d41e0ec196828` |
| `tusd` policy id | `def68337867cb4f1f95b6b811fedbfcdd7780d10a95cc072077088ea` |
| Demo operation state NFT | `501a974682b5792ce6fa878ac31ce73e58be7799be4d41e0ec196828494e562d58fed8f5614b05bea225a2ae14e3121119bb6635238308c93cefa905` |

Demo transactions (fictional data, run on preprod):

| Step | Transaction |
|---|---|
| Mint 10,000 tUSD (buyer) | [`9a9ab23c84e00f11e474475b1cd5f96ffd161d5337c71bed20dc6a24c00f271d`](https://preprod.cardanoscan.io/transaction/9a9ab23c84e00f11e474475b1cd5f96ffd161d5337c71bed20dc6a24c00f271d) |
| Mint 3000 tUSD (investor1) | [`2aea3646c7a87b1bbeef8f1f283d282c1cfa688beb4985d01da09b96d6c53f29`](https://preprod.cardanoscan.io/transaction/2aea3646c7a87b1bbeef8f1f283d282c1cfa688beb4985d01da09b96d6c53f29) |
| Mint 2500 tUSD (investor2) | [`65c4e5620cb189bfb0cec211ef05c9adc1a5fef28ce703c6d34620afc6c60aa3`](https://preprod.cardanoscan.io/transaction/65c4e5620cb189bfb0cec211ef05c9adc1a5fef28ce703c6d34620afc6c60aa3) |
| Mint 3000 tUSD (investor3) | [`34ff6b7d0026ab151fc41f226b9ddd28e853ff992cae88f5047a530b09ab779c`](https://preprod.cardanoscan.io/transaction/34ff6b7d0026ab151fc41f226b9ddd28e853ff992cae88f5047a530b09ab779c) |
| Create operation (producer + verifier) | [`ea9eb6ff88346ed49bdc4e9c3fd4b89c013d51ab99425ea7ed163ace819ffc65`](https://preprod.cardanoscan.io/transaction/ea9eb6ff88346ed49bdc4e9c3fd4b89c013d51ab99425ea7ed163ace819ffc65) |
| Accept (buyer) | [`e990a9581a4c7bd7ac90c0ca92c8dfde7a84fe4d5123065729a7bca2ae96aa89`](https://preprod.cardanoscan.io/transaction/e990a9581a4c7bd7ac90c0ca92c8dfde7a84fe4d5123065729a7bca2ae96aa89) |
| Contribute 3000 (investor1) | [`d711234712cafcc6f0601d9ddcf714b217aa7ec807851f6b13b1b2f822df3402`](https://preprod.cardanoscan.io/transaction/d711234712cafcc6f0601d9ddcf714b217aa7ec807851f6b13b1b2f822df3402) |
| Contribute 2500 (investor2) | [`49442f378dd7b76a7ef1b087e64ca1b10a60dc07bb547fb824ac67ea996a7e69`](https://preprod.cardanoscan.io/transaction/49442f378dd7b76a7ef1b087e64ca1b10a60dc07bb547fb824ac67ea996a7e69) |
| Contribute 3000 (investor3) | [`280aee17dac33811cc52e56b3a29f8e13e4f19228e5744a54b4482952c19599b`](https://preprod.cardanoscan.io/transaction/280aee17dac33811cc52e56b3a29f8e13e4f19228e5744a54b4482952c19599b) |
| Disburse financing to producer | [`e78fc3b0d0e7c78a4ea6d0def8130aaf8ffddba5e59481e76eff73e69fe05ff5`](https://preprod.cardanoscan.io/transaction/e78fc3b0d0e7c78a4ea6d0def8130aaf8ffddba5e59481e76eff73e69fe05ff5) |
| Repay 10,000 (buyer) | [`2931c70a59ff7e46cd0306c5feb872028d0a181eb0b8c2005d519f7291d9e423`](https://preprod.cardanoscan.io/transaction/2931c70a59ff7e46cd0306c5feb872028d0a181eb0b8c2005d519f7291d9e423) |
| Claim (investor1) | [`d5f515c677a5c58fde56e8eadd8678fde0fb34592b1260c24f29a94e659d198d`](https://preprod.cardanoscan.io/transaction/d5f515c677a5c58fde56e8eadd8678fde0fb34592b1260c24f29a94e659d198d) |
| Claim (investor2) | [`9ea2d49d8ef11271209062feb893e3915e04ac1f70f9d4e668210813c560ce85`](https://preprod.cardanoscan.io/transaction/9ea2d49d8ef11271209062feb893e3915e04ac1f70f9d4e668210813c560ce85) |
| Claim (investor3) | [`c800ffc456e4b13e56792dde6aca9a6d46593bfe6b31aad06301fbd1c347050b`](https://preprod.cardanoscan.io/transaction/c800ffc456e4b13e56792dde6aca9a6d46593bfe6b31aad06301fbd1c347050b) |
<!-- PREPROD:END -->

Second run on preprod, driven entirely from the web frontend with Eternl (the same operation lifecycle, a new invoice of 10,000 with financing of 8,500; the minted tUSD and the six wallets are the demo ones):

| Step | Transaction |
|---|---|
| Create operation (producer signs in the browser, verifier co-signs in `/verify`) | [`9705457df9076fd4a0740b410ec8450df2927d4a231ff6d149e9ce1774ed42f0`](https://preprod.cardanoscan.io/transaction/9705457df9076fd4a0740b410ec8450df2927d4a231ff6d149e9ce1774ed42f0) |
| Accept (buyer) | [`c33c35da45e60f03e991cdb843b03de8d1af043b022a546295dcaf32fedba48d`](https://preprod.cardanoscan.io/transaction/c33c35da45e60f03e991cdb843b03de8d1af043b022a546295dcaf32fedba48d) |
| Contribute 3000 (investor1) | [`a60d854728b52be664379eeaee34dab006f0b8727100611b8a4c327f3fdc16d4`](https://preprod.cardanoscan.io/transaction/a60d854728b52be664379eeaee34dab006f0b8727100611b8a4c327f3fdc16d4) |
| Contribute 2500 (investor2) | [`c32f1329ea3f27ba97735f50022582328a41f017313bc817e5d071c0d68802f9`](https://preprod.cardanoscan.io/transaction/c32f1329ea3f27ba97735f50022582328a41f017313bc817e5d071c0d68802f9) |
| Contribute 3000 (investor3) | [`1f658f4ee7e83ce6136b42ad6a7b45f1963992bab8761934ee99d2c502670fe2`](https://preprod.cardanoscan.io/transaction/1f658f4ee7e83ce6136b42ad6a7b45f1963992bab8761934ee99d2c502670fe2) |
| Disburse financing to producer | [`5f92096c10a8668b28eb11598d9b78de209fe95c3dde0a33e90f47caa706e9b0`](https://preprod.cardanoscan.io/transaction/5f92096c10a8668b28eb11598d9b78de209fe95c3dde0a33e90f47caa706e9b0) |
| Mint 10,000 tUSD (buyer, wallet-menu faucet) | [`ea6652a66254e2df5a3bb17274e38c2850bd87d72b67dc2bc2147e307b5abb12`](https://preprod.cardanoscan.io/transaction/ea6652a66254e2df5a3bb17274e38c2850bd87d72b67dc2bc2147e307b5abb12) |
| Repay 10,000 (buyer) | [`076bb370378c61369b25b9622c4ede1b99853b2220f43c0313477dc6e3ad38c6`](https://preprod.cardanoscan.io/transaction/076bb370378c61369b25b9622c4ede1b99853b2220f43c0313477dc6e3ad38c6) |
| Claim (1st investor) | [`061c9510f2d75ed7ef7395ddbdc776599e7c4409a480be25e33bc4bf9ec45598`](https://preprod.cardanoscan.io/transaction/061c9510f2d75ed7ef7395ddbdc776599e7c4409a480be25e33bc4bf9ec45598) |
| Claim (2nd investor) | [`4810515ff0bfdd889401c5144a1d02d7b3983720b26842c958099ce7a6d20ab0`](https://preprod.cardanoscan.io/transaction/4810515ff0bfdd889401c5144a1d02d7b3983720b26842c958099ce7a6d20ab0) |
| Claim (3rd investor, closes the operation) | [`668ca35c7b3b80de12cd083cd8420f0aaed2b43b2125fc159338beee5afcaf02`](https://preprod.cardanoscan.io/transaction/668ca35c7b3b80de12cd083cd8420f0aaed2b43b2125fc159338beee5afcaf02) |

On Cardano, "deploying" a validator means fixing its parameters: the address and policy id follow from the compiled blueprint and the verifier key (`just addresses`).

## ContractsLibrary: what we used and what we did not

Reviewed [input-output-hk/contracts-library](https://github.com/input-output-hk/contracts-library) at `main` (v0.2.0 of `contracts-library-aiken`).

| | Decision | Reason |
|---|---|---|
| `contracts_library/authorization` (`is_authorized`) | **Used** (as the `contracts-library-aiken` v0.2.0 dependency) | Verifier, buyer and producer are `Credential`s: a key is satisfied by a signature and a script by a withdraw-zero. A multisig or DAO can act as verifier without changing the contract. |
| `docs/ARCHITECTURE.md` composability rules | **Followed, with one documented deviation** | We check only our own UTxO, mint field and value delta. We additionally require exactly one script input per transaction (defence in depth against double satisfaction); the guideline asks validators not to constrain tx shape. |
| Escrow | **Not available** | The library lists escrow only as a candidate in its PRD; there is no implementation to reuse. InvoiceFi's state machine is written from scratch. |
| Linear vesting, Settings, DAO, smart wallet, event-triggered assets, upgradeability | **Not used** | None models invoice financing. Vesting is time-release only; Settings and upgradeability would add parameters and attack surface we do not need for a fixed-parameter validator. |
| Lean proofs / `tx3` off-chain | **Not used** | Out of scope for the hackathon timeline. |

Note for local builds: Aiken resolves GitHub dependencies through `github.com` archives. `on-chain/aiken.lock` pins `aiken-lang/stdlib v4.0.0` and `contracts-library-aiken v0.2.0`.

## Assumptions and limits

- **The contract does not force the buyer to pay.** If the buyer never repays, investors lose their contribution; repayment is only late-tolerant.
- **It does not prevent the same invoice from being registered twice.** The verifier must check that before co-signing.
- **The signature does not replace the legal assignment of the receivable.** On-chain state is evidence, not a legal transfer of the credit.
- **Not audited.** Testnet and fictional data only.
- Names and descriptions in the UI are *declared* demo data matched through hashes; only the datum is verified by the chain.
- The verifier is a single key fixed at deployment; it could be a script credential (multisig) without changing the validator.
- The UI shows the latest transaction of an operation, not full contribution history (no indexer of our own).
- tUSD has an open mint policy so anyone can test. A production deployment would use a real stable asset.
- Pro-rata payouts round down; the last claimant receives the remainder.

## Tooling notes

`cardano-init` generated the project (`AGENTS.md` and `CLAUDE.md` come from it). `just build` and `just test` do not require a key. Aiken resolves dependencies through GitHub archives; `on-chain/aiken.lock` pins them.
