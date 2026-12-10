"use client";

import { formatTusd, parseTusd, sha256Hex, waitForTx } from "invoicefi-off-chain";
import Link from "next/link";
import { useState } from "react";

import { ConfigWarning, TxStatus, useApp, type TxState } from "@/components/Wallet";
import { DEMO_INVOICES } from "@/lib/demo-data";
import { errorText } from "@/lib/format";

async function hashFile(f: File): Promise<string> {
  return sha256Hex(await f.arrayBuffer());
}

export default function NewInvoice() {
  const { wallet, contract, provider, problems } = useApp();
  const [buyer, setBuyer] = useState("");
  const [invoiceAmt, setInvoiceAmt] = useState("10000");
  const [financeAmt, setFinanceAmt] = useState("8500");
  const [fundMin, setFundMin] = useState("30");
  const [dueMin, setDueMin] = useState("60");
  const [invoiceHash, setInvoiceHash] = useState("");
  const [deliveryHash, setDeliveryHash] = useState("");
  const [partial, setPartial] = useState<string>();
  const [state, setState] = useState<TxState>({ phase: "idle" });

  const hex64 = (s: string) => /^[0-9a-f]{64}$/.test(s);
  let ia = 0n, fa = 0n;
  try { ia = parseTusd(invoiceAmt); fa = parseTusd(financeAmt); } catch { /* flagged below */ }
  const amountsOk = fa > 0n && fa < ia;
  const timesOk = Number(fundMin) > 0 && Number(dueMin) > Number(fundMin);
  const ready = !!contract && !!wallet && buyer.startsWith("addr") && amountsOk && timesOk && hex64(invoiceHash) && hex64(deliveryHash);

  async function useDemo() {
    const d = DEMO_INVOICES[0];
    const enc = new TextEncoder();
    setInvoiceHash(await sha256Hex(enc.encode(d.invoiceDoc)));
    setDeliveryHash(await sha256Hex(enc.encode(d.deliveryDoc)));
  }

  async function create() {
    if (!contract || !wallet) return;
    try {
      setState({ phase: "working", message: "Building the transaction…" });
      const now = Date.now();
      const { built } = await contract.createOperation({
        producerAddress: wallet.address,
        buyerAddress: buyer.trim(),
        invoiceAmount: ia,
        financingAmount: fa,
        fundingDeadline: now + Number(fundMin) * 60_000,
        dueDate: now + Number(dueMin) * 60_000,
        invoiceHash,
        deliveryHash,
      });
      setState({ phase: "working", message: "Sign with your wallet (the verifier signs next)…" });
      await built.sign();
      setPartial(built.partialTx);
      setState({ phase: "idle" });
    } catch (e) {
      setState({ phase: "error", message: errorText(e) });
    }
  }

  async function cosignHere() {
    if (!contract || !wallet || !provider || !partial) return;
    try {
      setState({ phase: "working", message: "Verifier co-signing and submitting…" });
      const txHash = await contract.cosignAndSubmit(partial, wallet.api as never);
      setState({ phase: "working", message: "Waiting for confirmation…" });
      await waitForTx(provider, txHash);
      setState({ phase: "done", txHash });
    } catch (e) {
      setState({ phase: "error", message: errorText(e) });
    }
  }

  return (
    <>
      <ConfigWarning />
      <h1>Register an invoice</h1>
      <p className="muted">
        Documents never leave your browser: only their SHA-256 hashes go on chain. The transaction needs two signatures:
        yours (producer) and the verifier&apos;s.
      </p>
      {!wallet && <p className="notice warn">Connect the producer wallet first.</p>}

      <div className="card">
        <label htmlFor="buyer">Buyer address</label>
        <input id="buyer" value={buyer} onChange={(e) => setBuyer(e.target.value)} placeholder="addr_test1…" />

        <div className="grid g2">
          <div><label htmlFor="ia">Invoice amount (tUSD)</label><input id="ia" inputMode="decimal" value={invoiceAmt} onChange={(e) => setInvoiceAmt(e.target.value)} /></div>
          <div><label htmlFor="fa">Financing requested (tUSD)</label><input id="fa" inputMode="decimal" value={financeAmt} onChange={(e) => setFinanceAmt(e.target.value)} /></div>
        </div>
        {!amountsOk && <p className="notice warn small">Financing must be above 0 and below the invoice amount.</p>}
        {amountsOk && <p className="muted small">Investors would put in {formatTusd(fa)} and receive {formatTusd(ia)} if the buyer pays.</p>}

        <div className="grid g2">
          <div><label htmlFor="fm">Funding window (minutes from now)</label><input id="fm" inputMode="numeric" value={fundMin} onChange={(e) => setFundMin(e.target.value)} /></div>
          <div><label htmlFor="dm">Invoice due (minutes from now)</label><input id="dm" inputMode="numeric" value={dueMin} onChange={(e) => setDueMin(e.target.value)} /></div>
        </div>
        {!timesOk && <p className="notice warn small">The due date must come after the funding deadline.</p>}
        <p className="muted small">Real invoices would use days; minutes keep the demo short.</p>

        <div className="grid g2">
          <div>
            <label htmlFor="if">Invoice file</label>
            <input id="if" type="file" onChange={async (e) => e.target.files?.[0] && setInvoiceHash(await hashFile(e.target.files[0]))} />
            <input aria-label="Invoice hash" value={invoiceHash} onChange={(e) => setInvoiceHash(e.target.value.trim().toLowerCase())} placeholder="SHA-256 (64 hex)" />
          </div>
          <div>
            <label htmlFor="df">Delivery note file</label>
            <input id="df" type="file" onChange={async (e) => e.target.files?.[0] && setDeliveryHash(await hashFile(e.target.files[0]))} />
            <input aria-label="Delivery note hash" value={deliveryHash} onChange={(e) => setDeliveryHash(e.target.value.trim().toLowerCase())} placeholder="SHA-256 (64 hex)" />
          </div>
        </div>
        <p><button className="btn" type="button" onClick={() => void useDemo()}>Use the fictional demo documents</button></p>

        <button className="btn primary" disabled={!ready || state.phase === "working"} onClick={() => void create()}>
          Build and sign as producer
        </button>
      </div>

      <TxStatus state={state} />

      {partial && (
        <div className="card" style={{ marginTop: 16 }}>
          <strong>Signed by the producer. Now the verifier must co-sign.</strong>
          <p className="muted small">Send this to the verifier. They open the <Link href="/verify">Verifier</Link> page, review it and submit it.</p>
          <textarea readOnly value={partial} onFocus={(e) => e.currentTarget.select()} aria-label="Partially signed transaction" />
          <button className="btn" onClick={() => void navigator.clipboard.writeText(partial)}>Copy</button>{" "}
          <button className="btn" onClick={() => void cosignHere()} disabled={state.phase === "working"}>
            I am also the verifier: co-sign here
          </button>
          <p className="muted small">The second button only works if the connected wallet holds the verifier key.</p>
        </div>
      )}
    </>
  );
}
