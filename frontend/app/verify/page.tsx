"use client";

import { formatTusd, waitForTx, type Operation } from "invoicefi-off-chain";
import Link from "next/link";
import { useState } from "react";

import { ConfigWarning, TxStatus, useApp, type TxState } from "@/components/Wallet";
import { config } from "@/lib/config";
import { demoIndex, type DemoInvoice } from "@/lib/demo-data";
import { errorText, fmtDate, short } from "@/lib/format";

export default function Verify() {
  const { wallet, contract, readOnly, provider } = useApp();
  const [raw, setRaw] = useState("");
  const [review, setReview] = useState<{ operation: Operation; signedBy: string[]; label?: DemoInvoice }>();
  const [state, setState] = useState<TxState>({ phase: "idle" });
  const [created, setCreated] = useState<string>();

  const isVerifier = wallet?.pkh === config.verifierKeyHash;

  async function doReview() {
    if (!readOnly) return;
    try {
      setState({ phase: "working", message: "Reading the transaction…" });
      const r = await readOnly.reviewCreation(raw.trim());
      const idx = await demoIndex();
      setReview({ operation: r.operation, signedBy: r.signedBy, label: idx[r.operation.datum.invoiceHash] });
      setState({ phase: "idle" });
    } catch (e) {
      setReview(undefined);
      setState({ phase: "error", message: errorText(e) });
    }
  }

  async function sign() {
    if (!contract || !wallet || !provider) return;
    try {
      setState({ phase: "working", message: "Approve in your wallet…" });
      const txHash = await contract.cosignAndSubmit(raw.trim(), wallet.api as never);
      setState({ phase: "working", message: "Waiting for confirmation…" });
      await waitForTx(provider, txHash);
      setCreated(txHash);
      setState({ phase: "done", txHash });
    } catch (e) {
      setState({ phase: "error", message: errorText(e) });
    }
  }

  const d = review?.operation.datum;
  return (
    <>
      <ConfigWarning />
      <h1>Verifier</h1>
      <p className="muted">
        The verifier checks the documents off chain (is the invoice real, delivered, not already financed) and co-signs the
        registration. The contract cannot check that the same invoice is not registered twice: that is this role&apos;s job.
      </p>
      {!isVerifier && <p className="notice warn">Connect the wallet that holds the verifier key to sign. You can still review.</p>}

      <div className="card">
        <label htmlFor="tx">Partially signed transaction (from the producer)</label>
        <textarea id="tx" value={raw} onChange={(e) => { setRaw(e.target.value); setReview(undefined); }} placeholder="84a400…" />
        <button className="btn" disabled={!raw.trim() || !readOnly} onClick={() => void doReview()}>Review</button>
      </div>

      <TxStatus state={state} />

      {review && d && (
        <div className="card" style={{ marginTop: 16 }}>
          <strong>What you would sign</strong>
          <table className="kv"><tbody>
            <tr><td>Producer</td><td className="wrap">{short(d.producerPkh, 12, 8)}{review.label && <> · {review.label.producerName} (declared)</>}</td></tr>
            <tr><td>Buyer</td><td className="wrap">{short(d.buyerPkh, 12, 8)}{review.label && <> · {review.label.buyerName} (declared)</>}</td></tr>
            <tr><td>Invoice / financing</td><td>{formatTusd(d.invoiceAmount)} / {formatTusd(d.financingAmount)} tUSD</td></tr>
            <tr><td>Funding deadline</td><td>{fmtDate(d.fundingDeadline)}</td></tr>
            <tr><td>Due date</td><td>{fmtDate(d.dueDate)}</td></tr>
            <tr><td>Invoice hash</td><td className="wrap"><code>{d.invoiceHash}</code></td></tr>
            <tr><td>Delivery-note hash</td><td className="wrap"><code>{d.deliveryHash}</code></td></tr>
            <tr><td>Already signed by</td><td className="wrap">{review.signedBy.map((k) => short(k, 10, 6)).join(", ") || "nobody"}</td></tr>
          </tbody></table>
          <p className="muted small">Hash the documents you received and compare them with the two hashes above before signing.</p>
          <button className="btn primary" disabled={!isVerifier || state.phase === "working" || !!created} onClick={() => void sign()}>
            Co-sign and submit
          </button>
          {created && <p><Link href="/operations">See it in Operations</Link></p>}
        </div>
      )}
    </>
  );
}
