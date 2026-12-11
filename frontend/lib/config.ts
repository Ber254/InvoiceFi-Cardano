// All configuration comes from NEXT_PUBLIC_* variables (see ../.env.example). Next inlines
// them at build time, so each one is read with its literal name.
export type Network = "preview" | "preprod" | "mainnet";

export const config = {
  network: (process.env.NEXT_PUBLIC_CARDANO_NETWORK ?? "preprod") as Network,
  /** Blockfrost project id for the network above. Public by nature: it ships to the browser. */
  blockfrostKey: (process.env.NEXT_PUBLIC_BLOCKFROST_API_KEY ?? "").trim(),
  /** Custom Blockfrost-compatible endpoint (e.g. Demeter). Empty = blockfrost.io. */
  blockfrostBaseUrl: (process.env.NEXT_PUBLIC_BLOCKFROST_BASE_URL ?? "").trim(),
  /** Header that carries the key for the custom endpoint. */
  blockfrostAuthHeader: (process.env.NEXT_PUBLIC_BLOCKFROST_AUTH_HEADER ?? "dmtr-api-key").trim(),
  /** Optional Koios token. Without it the public Koios endpoint is used. */
  koiosKey: (process.env.NEXT_PUBLIC_KOIOS_API_KEY ?? "").trim(),
  /** Payment key hash of the verifier: a parameter of the script, so it fixes the script address. */
  verifierKeyHash: (process.env.NEXT_PUBLIC_VERIFIER_KEY_HASH ?? "").trim(),
  /** tUSD policy id. Empty = the bundled open test policy. */
  tusdPolicyId: (process.env.NEXT_PUBLIC_TUSD_POLICY_ID ?? "").trim(),
};

export const explorerTx = (hash: string): string =>
  `https://${config.network === "mainnet" ? "" : config.network + "."}cardanoscan.io/transaction/${hash}`;
export const explorerAddress = (addr: string): string =>
  `https://${config.network === "mainnet" ? "" : config.network + "."}cardanoscan.io/address/${addr}`;

export function configProblems(): string[] {
  const out: string[] = [];
  if (!/^[0-9a-f]{56}$/.test(config.verifierKeyHash)) {
    out.push("NEXT_PUBLIC_VERIFIER_KEY_HASH is missing or is not a 56-character hex key hash.");
  }
  return out;
}
