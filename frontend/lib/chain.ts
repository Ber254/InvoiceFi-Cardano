import { BlockfrostProvider, KoiosProvider } from "@meshsdk/core";
import { InvoiceFiContract, tusdPolicyId, type ChainProvider } from "invoicefi-off-chain";

import { config } from "./config";

/** Blockfrost when a key is set, otherwise Koios (public endpoint, or with a token). */
export function makeProvider(): ChainProvider {
  if (config.blockfrostKey && config.blockfrostBaseUrl) {
    const p = new BlockfrostProvider(config.blockfrostBaseUrl);
    (p as unknown as { _axiosInstance: { defaults: { headers: { common: Record<string, string> } } } })
      ._axiosInstance.defaults.headers.common[config.blockfrostAuthHeader] = config.blockfrostKey;
    return p;
  }
  if (config.blockfrostKey) return new BlockfrostProvider(config.blockfrostKey);
  if (config.network === "mainnet") throw new Error("Mainnet is not supported by this demo");
  if (config.koiosKey) return new KoiosProvider(config.network, config.koiosKey);
  return new KoiosProvider(`https://${config.network}.koios.rest/api/v1`);
}

export function providerName(): string {
  return config.blockfrostKey ? (config.blockfrostBaseUrl ? "Demeter" : "Blockfrost") : "Koios";
}

/** A contract bound to a CIP-30 wallet, or read-only (wallet omitted). */
export function makeContract(provider: ChainProvider, wallet?: unknown): InvoiceFiContract {
  return new InvoiceFiContract({
    provider,
    network: config.network,
    // A read-only contract never builds a transaction; the wallet is only used when it does.
    wallet: (wallet ?? {}) as never,
    tusdPolicyId: config.tusdPolicyId || tusdPolicyId(),
    verifierKeyHash: config.verifierKeyHash,
  });
}
