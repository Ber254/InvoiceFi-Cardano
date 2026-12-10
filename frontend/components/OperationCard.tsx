"use client";

import { formatTusd, type Operation } from "invoicefi-off-chain";
import Link from "next/link";

import { fmtDate, grossReturnPct, STATUS_LABEL } from "@/lib/format";
import type { DemoInvoice } from "@/lib/demo-data";

export function StatusBadge({ status }: { status: Operation["datum"]["status"] }) {
  return <span className={`badge ${status}`}>{STATUS_LABEL[status]}</span>;
}

export function OperationCard({ op, label }: { op: Operation; label?: DemoInvoice }) {
  const d = op.datum;
  const pct = d.financingAmount > 0n ? Number((d.totalContributed * 100n) / d.financingAmount) : 0;
  return (
    <Link href={`/operations/${op.nftName}`} className="card op">
      <div className="row">
        <strong>{label ? `${label.producerName} → ${label.buyerName}` : `Invoice ${op.nftName.slice(8, 16)}`}</strong>
        <StatusBadge status={d.status} />
      </div>
      {label && <div className="muted small">{label.key} · declared</div>}
      <div className="opgrid">
        <div><div className="k">Invoice</div><div className="v">{formatTusd(d.invoiceAmount)}</div></div>
        <div><div className="k">Target</div><div className="v">{formatTusd(d.financingAmount)}</div></div>
        <div><div className="k">Gross return</div><div className="v">{grossReturnPct(d.invoiceAmount, d.financingAmount)}%</div></div>
        <div><div className="k">Due</div><div className="v">{fmtDate(d.dueDate)}</div></div>
      </div>
      <div className="bar-track" aria-label={`Funded ${pct}%`}><div className="bar-fill" style={{ width: `${pct}%` }} /></div>
      <div className="muted small">
        {formatTusd(d.totalContributed)} of {formatTusd(d.financingAmount)} funded ({pct}%)
      </div>
    </Link>
  );
}
