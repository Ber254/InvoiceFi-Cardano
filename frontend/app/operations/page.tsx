"use client";

import type { Operation } from "invoicefi-off-chain";
import { useCallback, useEffect, useState } from "react";

import { OperationCard } from "@/components/OperationCard";
import { ConfigWarning, useApp } from "@/components/Wallet";
import { demoIndex, type DemoInvoice } from "@/lib/demo-data";
import { errorText } from "@/lib/format";

export default function Operations() {
  const { readOnly } = useApp();
  const [ops, setOps] = useState<Operation[]>();
  const [labels, setLabels] = useState<Record<string, DemoInvoice>>({});
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    if (!readOnly) return;
    try {
      setError(undefined);
      setOps(await readOnly.listOperations());
    } catch (e) {
      setError(errorText(e));
    }
  }, [readOnly]);

  useEffect(() => {
    void load();
    void demoIndex().then(setLabels);
  }, [load]);

  return (
    <>
      <ConfigWarning />
      <div className="row">
        <h1>Operations</h1>
        <button className="btn" onClick={() => void load()}>Refresh</button>
      </div>
      <p className="muted">Read directly from the chain. Names marked <em>declared</em> are not verified on chain.</p>
      {error && <p className="notice error" role="alert">Could not read the chain: {error}</p>}
      {!ops && !error && readOnly && <p className="notice info"><span className="spinner" /> Loading operations…</p>}
      {ops && ops.length === 0 && <p className="card">No operations yet. Register the first invoice.</p>}
      <div className="grid g2">
        {ops?.sort((a, b) => Number(b.datum.dueDate - a.datum.dueDate)).map((op) => (
          <OperationCard key={op.nftName} op={op} label={labels[op.datum.invoiceHash]} />
        ))}
      </div>
    </>
  );
}
