import Link from "next/link";

import { ConfigWarning } from "@/components/Wallet";

export default function Home() {
  return (
    <>
      <ConfigWarning />
      <h1>Cash today against invoices already delivered</h1>
      <p className="lead">
        A supplier that has delivered goods and has them accepted by the buyer should not have to wait 60 or 90 days
        to be paid. InvoiceFi lets investors advance that cash and collect the full invoice when the buyer pays.
      </p>
      <p>
        <Link href="/operations" className="btn primary">See operations</Link>{" "}
        <Link href="/new" className="btn">Register an invoice</Link>
      </p>

      <h2>The problem</h2>
      <div className="card">
        Producers with long payment terms carry the cost of financing their customers. Traditional factoring is slow,
        opaque and mostly out of reach for small producers. The first use case here is a licensed medicinal producer that
        sells to a laboratory, but nothing in the protocol depends on the industry.
      </div>

      <h2>How it works</h2>
      <ol className="steps">
        <li><strong>Register.</strong> The producer submits the invoice and delivery-note hashes. A verifier co-signs after checking the documents off chain.</li>
        <li><strong>Accept.</strong> The buyer accepts the delivery with their own wallet, before the funding deadline.</li>
        <li><strong>Fund.</strong> Investors contribute tUSD and receive participation tokens 1:1. Contributions cannot exceed the target.</li>
        <li><strong>Disburse.</strong> Once the target is complete, the financing goes to the producer in a single transaction.</li>
        <li><strong>Repay.</strong> The buyer pays the exact invoice amount to the contract.</li>
        <li><strong>Claim.</strong> Each investor burns their tokens and receives their pro-rata share. If funding fails, investors can refund after the deadline.</li>
      </ol>

      <h2>What the chain enforces, and what it does not</h2>
      <div className="grid g2">
        <div className="card">
          <strong>Enforced on chain</strong>
          <ul>
            <li>Amounts, deadlines and who may act in each state.</li>
            <li>Funds move only along the state machine; the rest is locked.</li>
            <li>Exact pro-rata payouts; no one can take another investor&apos;s share.</li>
            <li>The verifier&apos;s signature on every registration.</li>
          </ul>
        </div>
        <div className="card">
          <strong>Not enforced</strong>
          <ul>
            <li>The contract cannot force the buyer to pay.</li>
            <li>It does not prevent the same invoice being registered twice: the verifier checks that.</li>
            <li>The signature does not replace the legal assignment of the receivable.</li>
            <li>Not audited. Testnet only.</li>
          </ul>
        </div>
      </div>
    </>
  );
}
