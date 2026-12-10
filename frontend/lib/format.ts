import type { Status } from "invoicefi-off-chain";

export const short = (s: string, head = 8, tail = 6): string =>
  s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`;

export const fmtDate = (ms: bigint | number): string =>
  new Date(Number(ms)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function countdown(ms: number): string {
  const abs = Math.abs(ms) / 1000;
  const m = Math.floor(abs / 60);
  const s = Math.floor(abs % 60);
  const txt = m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
  return ms >= 0 ? `in ${txt}` : `${txt} ago`;
}

export const STATUS_LABEL: Record<Status, string> = {
  PendingAcceptance: "Awaiting buyer",
  Open: "Open for funding",
  Funded: "Funded",
  Repaid: "Repaid",
};

export const STATUS_HELP: Record<Status, string> = {
  PendingAcceptance: "The producer and verifier registered the invoice. The buyer has not accepted it yet.",
  Open: "The buyer accepted. Investors can contribute until the funding deadline.",
  Funded: "Financing reached the target and was paid to the producer. Waiting for the buyer to repay.",
  Repaid: "The buyer repaid the invoice. Investors can claim their share.",
};

/** Gross return for an investor if the invoice is repaid in full: (invoice - financing) / financing. */
export const grossReturnPct = (invoice: bigint, financing: bigint): string =>
  ((Number(invoice - financing) / Number(financing)) * 100).toFixed(2);

/** Turn a wallet/provider/builder error into one readable line. */
export function errorText(e: unknown): string {
  if (e instanceof Error) {
    const anyE = e as Error & { info?: string; code?: string | number };
    const base = anyE.info ?? e.message;
    return String(base).slice(0, 400);
  }
  if (typeof e === "object" && e && "info" in e) return String((e as { info: unknown }).info);
  return String(e).slice(0, 400);
}
