import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  customNetwork,
  KoiosProvider,
  MeshWallet,
  NetworkInput,
  resolvePaymentKeyHash,
  YaciProvider,
} from "@meshsdk/core";

import { ChainProvider, InvoiceFiContract, tusdPolicyId } from "./contract.js";

// Node-only helpers: reading configuration from the environment and wiring up a
// provider, wallets and the contract. Importing this in a browser bundle would
// pull in `node:fs` (via dotenv); frontends import the package root instead.
//
// How this project reaches the chain (driven by ../.env, never by secrets in code):
//
//   • INDEXER_URL set      → a local devnet (Yaci DevKit); no key needed.
//   • BLOCKFROST_API_KEY   → Blockfrost (a hosted project id for CARDANO_NETWORK).
//   • otherwise Koios      → public Koios endpoints; KOIOS_API_KEY is optional.

export type Network = "preview" | "preprod" | "mainnet";
const NETWORK_IDS: Record<Network, 0 | 1> = { preview: 0, preprod: 0, mainnet: 1 };

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; apiKey: string; baseUrl?: string; authHeader?: string }
  | { kind: "koios"; network: Network; apiKey?: string };

export const ROLES = ["verifier", "producer", "buyer", "investor1", "investor2", "investor3"] as const;
export type Role = (typeof ROLES)[number];

export type Env = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  /** Role name -> mnemonic words (only the roles present in the environment). */
  mnemonics: Partial<Record<Role, string[]>>;
};

export type EnvResult = { ok: true; env: Env } | { ok: false; missing: string[] };

/**
 * Load configuration. Reads the given dotenv files without overriding anything
 * already set in `process.env`. Wallet roles come from `<ROLE>_MNEMONIC`
 * (e.g. PRODUCER_MNEMONIC); `MNEMONIC` is accepted as the producer.
 */
export function loadEnv(envFiles = ["../.env", ".env.local", ".env"]): EnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }
  const network = (process.env.CARDANO_NETWORK ?? "preprod") as Network;
  const missing: string[] = [];
  if (!(network in NETWORK_IDS)) missing.push("CARDANO_NETWORK (one of preview|preprod|mainnet)");

  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
  const blockfrost = (process.env.BLOCKFROST_API_KEY ?? "").trim();
  let provider: ProviderConfig;
  if (indexerUrl) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    provider = { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined };
  } else if (blockfrost) {
    // blockfrost.io: the key is a project id. A custom endpoint (e.g. Demeter) has its own URL
    // and sends the key in a header (default `dmtr-api-key`).
    provider = {
      kind: "blockfrost",
      apiKey: blockfrost,
      baseUrl: (process.env.BLOCKFROST_BASE_URL ?? "").trim() || undefined,
      authHeader: (process.env.BLOCKFROST_AUTH_HEADER ?? "").trim() || undefined,
    };
  } else {
    provider = { kind: "koios", network, apiKey: (process.env.KOIOS_API_KEY ?? "").trim() || undefined };
  }

  const mnemonics: Env["mnemonics"] = {};
  for (const role of ROLES) {
    const raw = (process.env[`${role.toUpperCase()}_MNEMONIC`] ?? "").trim();
    if (raw) mnemonics[role] = raw.split(/\s+/);
  }
  const legacy = (process.env.MNEMONIC ?? "").trim();
  if (legacy && !mnemonics.producer) mnemonics.producer = legacy.split(/\s+/);

  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, env: { network, networkId: NETWORK_IDS[network], provider, mnemonics } };
}

/** Construct the chain provider described by the environment. */
export function createProvider(config: ProviderConfig): ChainProvider {
  switch (config.kind) {
    case "yaci":
      return config.adminUrl ? new YaciProvider(config.url, config.adminUrl) : new YaciProvider(config.url);
    case "blockfrost": {
      if (!config.baseUrl) return new BlockfrostProvider(config.apiKey);
      const p = new BlockfrostProvider(config.baseUrl);
      // MeshJS only sends a `project_id` header for blockfrost.io; add the endpoint's own header.
      (p as unknown as { _axiosInstance: { defaults: { headers: { common: Record<string, string> } } } })
        ._axiosInstance.defaults.headers.common[config.authHeader ?? "dmtr-api-key"] = config.apiKey;
      return p;
    }
    case "koios":
      // With a token, Koios' authenticated endpoint; without, the public one.
      return config.apiKey
        ? new KoiosProvider(config.network as "preview" | "preprod", config.apiKey)
        : new KoiosProvider(`https://${config.network === "mainnet" ? "api" : config.network}.koios.rest/api/v1`);
  }
}

/**
 * The network to build for. Public networks are known by name. A local devnet
 * is a `customNetwork` with its own slot clock (it restarts with a new
 * genesis), derived from the indexer's genesis and latest block.
 */
export async function resolveNetwork(env: Env, provider: ChainProvider): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") return env.network;
  const api = provider as unknown as { get(path: string): Promise<any> };
  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await api.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // No genesis endpoint: keep the devnet default of 1 s slots.
  }
  const block = await api.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

/** A mnemonic-backed wallet sharing the provider (so its UTxO cache is cleared on submit). */
export async function walletFromMnemonic(
  provider: ChainProvider,
  networkId: 0 | 1,
  words: string[],
): Promise<MeshWallet> {
  const wallet = new MeshWallet({
    networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  return wallet;
}

/** Payment key hash (hex) of a wallet's first address. */
export async function keyHashOf(wallet: MeshWallet): Promise<string> {
  return resolvePaymentKeyHash(await wallet.getChangeAddress());
}

/** Contract bound to one wallet; `tusdPolicy` defaults to the bundled open tUSD policy. */
export function contractFor(options: {
  provider: ChainProvider;
  network: NetworkInput;
  wallet: MeshWallet;
  verifierKeyHash: string;
  tusdPolicy?: string;
}): InvoiceFiContract {
  return new InvoiceFiContract({
    provider: options.provider,
    network: options.network,
    wallet: options.wallet,
    tusdPolicyId: options.tusdPolicy ?? tusdPolicyId(),
    verifierKeyHash: options.verifierKeyHash,
  });
}

/**
 * Fund an address from the devnet faucet (Yaci). No-op elsewhere: on preprod
 * use the Cardano testnet faucet. `ada` is in ADA, not lovelace.
 */
export async function topupOnDevnet(provider: ChainProvider, address: string, ada: string): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}
