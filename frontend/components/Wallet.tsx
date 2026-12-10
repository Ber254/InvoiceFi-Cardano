"use client";

import { BrowserWallet, resolvePaymentKeyHash } from "@meshsdk/core";
import { InvoiceFiContract, formatTusd, waitForTx, type ChainProvider } from "invoicefi-off-chain";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { makeContract, makeProvider, providerName } from "@/lib/chain";
import { config, configProblems, explorerTx } from "@/lib/config";
import { errorText } from "@/lib/format";

type Connected = { name: string; api: BrowserWallet; address: string; pkh: string };

type Ctx = {
  provider: ChainProvider | undefined;
  readOnly: InvoiceFiContract | undefined;
  contract: InvoiceFiContract | undefined;
  wallet: Connected | undefined;
  installed: { name: string; icon: string }[];
  tusd: bigint | undefined;
  problems: string[];
  connect(name: string): Promise<void>;
  disconnect(): void;
  refreshBalance(): Promise<void>;
};

const WalletCtx = createContext<Ctx | undefined>(undefined);
export const useApp = (): Ctx => {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useApp outside <AppProvider>");
  return c;
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const problems = useMemo(configProblems, []);
  const [provider, setProvider] = useState<ChainProvider>();
  const [installed, setInstalled] = useState<{ name: string; icon: string }[]>([]);
  const [wallet, setWallet] = useState<Connected>();
  const [tusd, setTusd] = useState<bigint>();

  useEffect(() => {
    if (problems.length === 0) {
      try {
        setProvider(makeProvider());
      } catch {
        /* surfaced by pages through `provider === undefined` */
      }
    }
    // Wallet extensions inject after load.
    const t = setTimeout(() => {
      setInstalled(BrowserWallet.getInstalledWallets().map((w) => ({ name: w.id ?? w.name, icon: w.icon })));
    }, 400);
    return () => clearTimeout(t);
  }, [problems]);

  const readOnly = useMemo(
    () => (provider && problems.length === 0 ? makeContract(provider) : undefined),
    [provider, problems],
  );
  const contract = useMemo(
    () => (provider && wallet && problems.length === 0 ? makeContract(provider, wallet.api) : undefined),
    [provider, wallet, problems],
  );

  const refreshBalance = useCallback(async () => {
    if (readOnly && wallet) setTusd(await readOnly.tusdBalanceOf(wallet.address).catch(() => undefined));
  }, [readOnly, wallet]);
  useEffect(() => {
    void refreshBalance();
  }, [refreshBalance]);

  const connect = useCallback(async (name: string) => {
    const api = await BrowserWallet.enable(name);
    const address = await api.getChangeAddress();
    setWallet({ name, api, address, pkh: resolvePaymentKeyHash(address) });
  }, []);
  const disconnect = useCallback(() => {
    setWallet(undefined);
    setTusd(undefined);
  }, []);

  return (
    <WalletCtx.Provider
      value={{ provider, readOnly, contract, wallet, installed, tusd, problems, connect, disconnect, refreshBalance }}
    >
      {children}
    </WalletCtx.Provider>
  );
}

// ------------------------------------------------------------------ tx runner ---

export type TxState =
  | { phase: "idle" }
  | { phase: "working"; message: string }
  | { phase: "done"; txHash: string }
  | { phase: "error"; message: string };

/** Build -> wallet signature -> submit -> wait for confirmation, with a message for each step. */
export function useTxRunner(onDone?: () => void) {
  const { provider, refreshBalance } = useApp();
  const [state, setState] = useState<TxState>({ phase: "idle" });
  const run = useCallback(
    async (build: () => Promise<{ sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string }>) => {
      if (!provider) return;
      try {
        setState({ phase: "working", message: "Building the transaction…" });
        const built = await build();
        setState({ phase: "working", message: "Approve the transaction in your wallet…" });
        await built.sign();
        setState({ phase: "working", message: "Submitting…" });
        await built.submit();
        setState({ phase: "working", message: "Waiting for confirmation (about 20-60 s on preprod)…" });
        await waitForTx(provider, built.txHash);
        setState({ phase: "done", txHash: built.txHash });
        await refreshBalance();
        onDone?.();
      } catch (e) {
        setState({ phase: "error", message: errorText(e) });
      }
    },
    [provider, refreshBalance, onDone],
  );
  return { state, run, reset: () => setState({ phase: "idle" }) };
}

export function TxStatus({ state }: { state: TxState }) {
  if (state.phase === "idle") return null;
  if (state.phase === "working") return <p className="notice info" aria-live="polite"><span className="spinner" /> {state.message}</p>;
  if (state.phase === "error") return <p className="notice error" role="alert">{state.message}</p>;
  return (
    <p className="notice ok" aria-live="polite">
      Confirmed on chain.{" "}
      <a href={explorerTx(state.txHash)} target="_blank" rel="noreferrer">
        {state.txHash.slice(0, 12)}…
      </a>
    </p>
  );
}

// -------------------------------------------------------------------- header ---

export function WalletButton() {
  const { wallet, installed, connect, disconnect, tusd, contract, refreshBalance } = useApp();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string>();
  const faucet = useTxRunner();
  const [amount] = useState("10000");

  if (!wallet) {
    return (
      <div className="wallet">
        <button className="btn primary" onClick={() => setOpen(!open)}>Connect wallet</button>
        {open && (
          <div className="menu">
            {installed.length === 0 && <p className="muted small">No CIP-30 wallet detected. Install Eternl, Lace or Nami and reload.</p>}
            {installed.map((w) => (
              <button
                key={w.name}
                className="menu-item"
                onClick={() => connect(w.name).then(() => setOpen(false)).catch((e) => setErr(errorText(e)))}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.icon} alt="" width={18} height={18} /> {w.name}
              </button>
            ))}
            {err && <p className="notice error small">{err}</p>}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="wallet">
      <button className="btn" onClick={() => setOpen(!open)} title={wallet.address}>
        {wallet.name} · {tusd === undefined ? "…" : formatTusd(tusd)} tUSD
      </button>
      {open && (
        <div className="menu">
          <p className="small muted">Connected address</p>
          <code className="small wrap">{wallet.address}</code>
          <button
            className="menu-item"
            disabled={!contract || faucet.state.phase === "working"}
            onClick={() => faucet.run(() => contract!.mintTusd(BigInt(amount) * 1_000_000n))}
          >
            Get {Number(amount).toLocaleString()} test tUSD
          </button>
          <p className="muted small">tUSD is a test token with an open mint policy. It has no value.</p>
          <TxStatus state={faucet.state} />
          <button className="menu-item" onClick={() => void refreshBalance()}>Refresh balance</button>
          <button className="menu-item" onClick={() => { disconnect(); setOpen(false); }}>Disconnect</button>
        </div>
      )}
    </div>
  );
}

export function NetworkBadge() {
  return <span className="badge net">{config.network} · {providerName()}</span>;
}

export function ConfigWarning() {
  const { problems } = useApp();
  if (problems.length === 0) return null;
  return (
    <div className="notice error" role="alert">
      <strong>Configuration incomplete.</strong>
      <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
      <p className="small">Copy <code>.env.example</code> to <code>frontend/.env.local</code> and fill it in. See the README.</p>
    </div>
  );
}
