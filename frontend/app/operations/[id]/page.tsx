"use client";

import { DEADLINE_MARGIN_MS, formatTusd, parseTusd, type Operation } from "invoicefi-off-chain";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { StatusBadge } from "@/components/OperationCard";
import { ConfigWarning, TxStatus, useApp, useTxRunner } from "@/components/Wallet";
import { explorerAddress, explorerTx } from "@/lib/config";
import { demoIndex, type DemoInvoice } from "@/lib/demo-data";
import { countdown, errorText, fmtDate, grossReturnPct, short, STATUS_HELP } from "@/lib/format";

const STEPS = ["Registered", "Accepted by buyer", "Financing paid out", "Repaid by buyer"] as const;
const STEP_OF = { PendingAcceptance: 0, Open: 1, Funded: 2, Repaid: 3 } as const;

export default function OperationDetail() {
  const { id } = useParams<{ id: string }>();
  const { readOnly, contract, wallet, provider, tusd } = useApp();
  const [op, setOp] = useState<Operation | null>();
  const [label, setLabel] = useState<DemoInvoice>();
  const [error, setError] = useState<string>();
  const [shares, setShares] = useState(0n);
  const [amount, setAmount] = useState("");
  const [now, setNow] = useState(Date.now());
  const lastTx = useRef<string | undefined>(undefined);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    if (!readOnly) return;
    try {
      setError(undefined);
      const found = (await readOnly.listOperations()).find((o) => o.nftName === id);
      setOp(found ?? null);
      lastTx.current = found?.utxo.input.txHash;
      if (found) {
        const idx = await demoIndex();
        setLabel(idx[found.datum.invoiceHash]);
      }
    } catch (e) {
      setError(errorText(e));
    }
  }, [readOnly, id]);
  useEffect(() => void load(), [load]);

  useEffect(() => {
    if (!op || !wallet || !provider) return setShares(0n);
    provider
      .fetchAddressUTxOs(wallet.address, op.shareUnit)
      .then((us) =>
        setShares(us.reduce((s, u) => s + u.output.amount.filter((a) => a.unit === op.shareUnit).reduce((x, a) => x + BigInt(a.quantity), 0n), 0n)),
      )
      .catch(() => setShares(0n));
  }, [op, wallet, provider]);

  // After a transaction the indexer lags a few seconds: re-read until the UTxO changes.
  const afterTx = useCallback(async () => {
    const before = lastTx.current;
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      await load();
      if (lastTx.current !== before) return;
    }
  }, [load]);
  const tx = useTxRunner(afterTx);
  const busy = tx.state.phase === "working";

  if (!readOnly) return <ConfigWarning />;
  if (error) return <p className="notice error" role="alert">Could not read the chain: {error}</p>;
  if (op === undefined) return <p className="notice info"><span className="spinner" /> Loading…</p>;
  if (op === null) {
    return (
      <div className="card">
        <strong>This operation is no longer on chain.</strong>
        <p className="muted">It was fully claimed, refunded or cancelled, which closes it and burns its state token.</p>
      </div>
    );
  }

  const d = op.datum;
  const me = wallet?.pkh;
  const isBuyer = me === d.buyerPkh;
  const isProducer = me === d.producerPkh;
  const deadline = Number(d.fundingDeadline);
  const beforeDeadline = now < deadline - DEADLINE_MARGIN_MS;
  const afterDeadline = now > deadline + DEADLINE_MARGIN_MS;
  const remaining = d.financingAmount - d.totalContributed;
  const pct = Number((d.totalContributed * 100n) / d.financingAmount);

  let parsed: bigint | undefined;
  try { parsed = amount ? parseTusd(amount) : undefined; } catch { parsed = undefined; }
  const amountOk = parsed !== undefined && parsed > 0n && parsed <= remaining && (tusd === undefined || parsed <= tusd);

  const c = contract;
  const connected = !!wallet && !!c;
  const actions: React.ReactNode[] = [];
  if (!connected) actions.push(<p key="c" className="muted">Connect a wallet to act on this operation.</p>);
  else {
    if (d.status === "PendingAcceptance") {
      if (isBuyer) actions.push(
        <button key="a" className="btn primary" disabled={busy || !beforeDeadline} onClick={() => tx.run(() => c.accept(op))}>
          Accept delivery
        </button>,
      );
      if (isProducer) actions.push(
        <button key="x" className="btn" disabled={busy} onClick={() => tx.run(() => c.cancel(op))}>Cancel operation</button>,
      );
      if (!isBuyer && !isProducer) actions.push(<p key="w" className="muted">Waiting for the buyer to accept.</p>);
    }
    if (d.status === "Open") {
      if (remaining > 0n && beforeDeadline) actions.push(
        <div key="k">
          <label htmlFor="amt">Contribute (tUSD) — up to {formatTusd(remaining)}</label>
          <div className="row" style={{ justifyContent: "flex-start" }}>
            <input id="amt" style={{ maxWidth: 200 }} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="3000" />
            <button className="btn primary" disabled={busy || !amountOk} onClick={() => parsed && tx.run(() => c.contribute(op, parsed!))}>Contribute</button>
          </div>
          {amount && !amountOk && <p className="notice warn small">Enter an amount between 0 and {formatTusd(remaining)}{tusd !== undefined ? `; you hold ${formatTusd(tusd)} tUSD` : ""}.</p>}
        </div>,
      );
      if (remaining === 0n) actions.push(
        <button key="d" className="btn primary" disabled={busy} onClick={() => tx.run(() => c.disburse(op))}>
          Disburse financing to the producer
        </button>,
      );
      if (remaining > 0n && afterDeadline && shares > 0n) actions.push(
        <button key="r" className="btn primary" disabled={busy} onClick={() => tx.run(() => c.refund(op, shares))}>
          Refund my {formatTusd(shares)} tUSD
        </button>,
      );
      if (remaining > 0n && afterDeadline && shares === 0n) actions.push(<p key="e" className="muted">Funding failed. Contributors can refund.</p>);
      if (isProducer && d.totalContributed === 0n) actions.push(
        <button key="x" className="btn" disabled={busy} onClick={() => tx.run(() => c.cancel(op))}>Cancel operation</button>,
      );
    }
    if (d.status === "Funded") {
      if (isBuyer) actions.push(
        <button key="p" className="btn primary" disabled={busy || (tusd !== undefined && tusd < d.invoiceAmount)} onClick={() => tx.run(() => c.repay(op))}>
          Repay {formatTusd(d.invoiceAmount)} tUSD
        </button>,
      );
      else actions.push(<p key="w" className="muted">Waiting for the buyer to repay. Repayment may be late: the contract cannot force it.</p>);
      if (isBuyer && tusd !== undefined && tusd < d.invoiceAmount) actions.push(<p key="l" className="notice warn small">You need {formatTusd(d.invoiceAmount)} tUSD. Use the faucet in the wallet menu.</p>);
    }
    if (d.status === "Repaid") {
      if (shares > 0n) actions.push(
        <button key="cl" className="btn primary" disabled={busy} onClick={() => tx.run(() => c.claim(op, shares))}>
          Claim for my {formatTusd(shares)} participation tokens
        </button>,
      );
      else actions.push(<p key="n" className="muted">Investors claim their share here. Your wallet holds no participation tokens for this operation.</p>);
    }
  }
  if (connected && shares > 0n && d.status !== "Repaid" && !(d.status === "Open" && afterDeadline)) {
    actions.push(<p key="s" className="muted small">You hold {formatTusd(shares)} participation tokens.</p>);
  }

  const current = STEP_OF[d.status];
  return (
    <>
      <div className="row">
        <h1>{label ? `${label.producerName} → ${label.buyerName}` : `Invoice ${op.nftName.slice(8, 16)}`}</h1>
        <StatusBadge status={d.status} />
      </div>
      <p className="muted">{STATUS_HELP[d.status]}</p>

      <div className="grid g2">
        <div className="card">
          <strong>Funding</strong>
          <div className="bar-track"><div className="bar-fill" style={{ width: `${pct}%` }} /></div>
          <p>{formatTusd(d.totalContributed)} of {formatTusd(d.financingAmount)} tUSD ({pct}%)</p>
          <table className="kv"><tbody>
            <tr><td>Invoice amount</td><td>{formatTusd(d.invoiceAmount)} tUSD</td></tr>
            <tr><td>Financing target</td><td>{formatTusd(d.financingAmount)} tUSD</td></tr>
            <tr><td>Gross return if repaid</td><td>{grossReturnPct(d.invoiceAmount, d.financingAmount)}%</td></tr>
            <tr><td>Funding deadline</td><td>{fmtDate(d.fundingDeadline)} <span className="muted">({countdown(deadline - now)})</span></td></tr>
            <tr><td>Invoice due</td><td>{fmtDate(d.dueDate)}</td></tr>
            <tr><td>Held by the contract</td><td>{formatTusd(op.tusdBalance)} tUSD</td></tr>
          </tbody></table>
        </div>
        <div className="card">
          <strong>Progress</strong>
          <ul className="tl" style={{ marginTop: 12 }}>
            {STEPS.map((s, i) => (
              <li key={s} className={i < current ? "done" : i === current ? "now" : ""}>{s}</li>
            ))}
          </ul>
          {d.status === "Open" && remaining > 0n && afterDeadline && <p className="notice warn small">Funding deadline passed with the target incomplete: refunds are open.</p>}
        </div>
      </div>

      <h2>Actions</h2>
      <div className="card">
        {actions}
        <TxStatus state={tx.state} />
      </div>

      <h2>Data</h2>
      <div className="card">
        <p className="small muted" style={{ marginTop: 0 }}>
          <span className="tag v1">on chain</span> is read from the validator&apos;s datum. <span className="tag v2">declared</span> comes from the demo and is not verified by the chain.
        </p>
        <table className="kv"><tbody>
          <tr><td>Producer <span className="tag v1">on chain</span></td><td className="wrap">{short(d.producerPkh, 12, 8)}{label && <> · {label.producerName} <span className="tag v2">declared</span></>}</td></tr>
          <tr><td>Buyer <span className="tag v1">on chain</span></td><td className="wrap">{short(d.buyerPkh, 12, 8)}{label && <> · {label.buyerName} <span className="tag v2">declared</span></>}</td></tr>
          <tr><td>Invoice hash (SHA-256) <span className="tag v1">on chain</span></td><td className="wrap"><code>{d.invoiceHash}</code></td></tr>
          <tr><td>Delivery-note hash <span className="tag v1">on chain</span></td><td className="wrap"><code>{d.deliveryHash}</code></td></tr>
          {label && <tr><td>Description <span className="tag v2">declared</span></td><td>{label.description}</td></tr>}
          <tr><td>Participation tokens outstanding</td><td>{formatTusd(d.tokensRemaining)}</td></tr>
          <tr><td>State token</td><td className="wrap"><code>{short(op.nftUnit, 16, 10)}</code></td></tr>
          <tr><td>Latest transaction</td><td><a href={explorerTx(op.utxo.input.txHash)} target="_blank" rel="noreferrer">{short(op.utxo.input.txHash, 12, 8)}</a></td></tr>
          <tr><td>Script address</td><td className="wrap"><a href={explorerAddress(op.utxo.output.address)} target="_blank" rel="noreferrer">{short(op.utxo.output.address, 16, 10)}</a></td></tr>
        </tbody></table>
        <p className="small muted">
          Only the original documents prove the invoice. Hash the file you hold and compare it with the value above.
        </p>
      </div>
    </>
  );
}
