import { blake2b } from "@noble/hashes/blake2b";
import {
  applyParamsToScript,
  builtinByteString,
  BuiltTx,
  conStr0,
  deserializeAddress,
  deserializeDatum,
  guard,
  IFetcher,
  ISubmitter,
  mConStr,
  mConStr0,
  mConStr1,
  mint,
  mPubKeyAddress,
  mVerificationKey,
  NetworkInput,
  output,
  pubKeyAddress,
  resolveScriptHash,
  serializeAddressObj,
  Signer,
  signedKeyHashes,
  signWitnesses,
  addWitnesses,
  toMeshUtxo,
  spend,
  stringToHex,
  TxBuilder,
  TxPart,
  TxWallet,
  UTxO,
  validity,
} from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

// Framework-agnostic InvoiceFi bindings: transaction builders for every action
// of the on-chain protocol (see ../spec/invoicefi.md) and readers for the
// operation UTxOs. No Node-only dependencies, so a browser can import it.
// The blueprint is bundled at build time from ../blueprint/plutus.json.

export const LANGUAGE_VERSION = "V3" as const;

/** tUSD has 6 decimals: 1 tUSD = 1_000_000 base units. */
export const TUSD_DECIMALS = 6;
export const TUSD_NAME = "tUSD";
export const TUSD_NAME_HEX = stringToHex(TUSD_NAME);
const NFT_PREFIX = "INV-";
const SHARE_PREFIX = "SHR-";
const SUFFIX_BYTES = 28;

/** Safety margin (ms) between a transaction's upper bound and the funding deadline. */
export const DEADLINE_MARGIN_MS = 1_000;
/** ADA kept in the operation UTxO once it holds tUSD (covers its min-UTxO). Returned to the last claimant. */
export const MIN_OPERATION_LOVELACE = 3_000_000n;

// -------------------------------------------------------------- blueprint ---

export type Blueprint = {
  validators: { title: string; compiledCode: string; hash?: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

export { bundledBlueprint };

export function findValidator(blueprint: Blueprint, suffix: string): string {
  const v = blueprint.validators.find((x) => x.title === suffix || x.title.endsWith(`.${suffix}`));
  if (!v) {
    const known = blueprint.validators.map((x) => x.title).join(", ");
    throw new Error(`Validator "${suffix}" not found in blueprint. Available: ${known}`);
  }
  return v.compiledCode;
}

export type InvoiceFiValidators = { invoice: string; tusd: string };

export function getValidators(blueprint: Blueprint): InvoiceFiValidators {
  return {
    invoice: findValidator(blueprint, "invoice.spend"),
    tusd: findValidator(blueprint, "tusd.mint"),
  };
}

export function getBundledValidators(): InvoiceFiValidators {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Run `just build-on-chain` " +
        "(writes ../blueprint/plutus.json), then rebuild the off-chain component.",
    );
  }
  return getValidators(bundledBlueprint);
}

// ------------------------------------------------------------------ types ---

export type Status = "PendingAcceptance" | "Open" | "Funded" | "Repaid";
const STATUSES: Status[] = ["PendingAcceptance", "Open", "Funded", "Repaid"];

/** The on-chain InvoiceDatum, with addresses as key hashes. Amounts are tUSD base units. */
export type InvoiceDatum = {
  producerPkh: string;
  producerStakeHash?: string;
  buyerPkh: string;
  invoiceAmount: bigint;
  financingAmount: bigint;
  totalContributed: bigint;
  /** POSIX ms */
  fundingDeadline: bigint;
  /** POSIX ms */
  dueDate: bigint;
  /** hex, 32 bytes (SHA-256) */
  invoiceHash: string;
  /** hex, 32 bytes (SHA-256) */
  deliveryHash: string;
  /** Participation tokens in circulation. */
  tokensRemaining: bigint;
  status: Status;
};

/** An operation read from the chain. */
export type Operation = {
  /** Hex asset name of the state NFT (`INV-` + 28 bytes). */
  nftName: string;
  /** Hex asset name of the participation token (`SHR-` + same 28 bytes). */
  shareName: string;
  nftUnit: string;
  shareUnit: string;
  datum: InvoiceDatum;
  /** tUSD currently held by the operation UTxO. */
  tusdBalance: bigint;
  utxo: UTxO;
};

export type CreateParams = {
  /** Bech32 address of the producer (receives the financing). */
  producerAddress: string;
  /** Bech32 address of the buyer (its payment key authorizes Accept/Repay). */
  buyerAddress: string;
  invoiceAmount: bigint;
  financingAmount: bigint;
  /** POSIX ms */
  fundingDeadline: number;
  /** POSIX ms */
  dueDate: number;
  invoiceHash: string;
  deliveryHash: string;
};

export type ChainProvider = IFetcher & ISubmitter;

export type InvoiceFiInput = {
  provider: ChainProvider;
  network: NetworkInput;
  /** Pays fees, gets the change and signs. MeshWallet or a CIP-30 API. */
  wallet: TxWallet;
  /** Policy id of the tUSD token (see `tusdPolicyId()`). */
  tusdPolicyId: string;
  /** Payment key hash (hex) of the verifier that co-signs every creation. */
  verifierKeyHash: string;
  /** Override the bundled validators (tests). */
  validators?: InvoiceFiValidators;
};

// Redeemer constructor indexes, in the order of `types.ak`.
const ACTION = { Accept: 0, Contribute: 1, Disburse: 2, Repay: 3, Claim: 4, Refund: 5, Cancel: 6 } as const;
type ActionName = keyof typeof ACTION;

// ---------------------------------------------------------------- helpers ---

const hexToBytes = (hex: string): Uint8Array => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const bytesToHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/**
 * `INV-` ++ first 28 bytes of blake2b_256(index_byte ++ tx_id). Must match `engine.nft_name_for`:
 * Aiken's `bytearray.push` PREPENDS the byte.
 */
export function nftNameFor(seedTxHash: string, seedIndex: number): string {
  if (!Number.isInteger(seedIndex) || seedIndex < 0 || seedIndex > 255) {
    throw new Error("Seed UTxO index must be 0..255");
  }
  const preimage = new Uint8Array(33);
  preimage[0] = seedIndex;
  preimage.set(hexToBytes(seedTxHash), 1);
  const digest = blake2b(preimage, { dkLen: 32 }).slice(0, SUFFIX_BYTES);
  return stringToHex(NFT_PREFIX) + bytesToHex(digest);
}

/** Participation-token name for a state-NFT name (same suffix, `SHR-` prefix). */
export function shareNameFor(nftNameHex: string): string {
  return stringToHex(SHARE_PREFIX) + nftNameHex.slice(stringToHex(NFT_PREFIX).length);
}

/** floor(funds * burned / outstanding): the on-chain payout rule (integers only). */
export function shareOf(funds: bigint, burned: bigint, outstanding: bigint): bigint {
  return (funds * burned) / outstanding;
}

/** SHA-256 of a document, hex. Runs in the browser; the file never leaves the device. */
export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return bytesToHex(new Uint8Array(digest));
}

/** Parse "1234.56" into base units (6 decimals) without floating point. */
export function parseTusd(text: string): bigint {
  const m = /^\s*(\d+)(?:\.(\d{0,6}))?\s*$/.exec(text.replace(/,/g, ""));
  if (!m) throw new Error(`Invalid tUSD amount: "${text}"`);
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
}

/** Format base units as a tUSD string with at least `minFraction` decimals. */
export function formatTusd(base: bigint, minFraction = 2): string {
  const neg = base < 0n;
  const abs = neg ? -base : base;
  const whole = abs / 1_000_000n;
  let frac = (abs % 1_000_000n).toString().padStart(6, "0");
  while (frac.length > minFraction && frac.endsWith("0")) frac = frac.slice(0, -1);
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}.${frac}`;
}

type AssetMap = Record<string, bigint>;

function toAssets(amount: UTxO["output"]["amount"]): AssetMap {
  const out: AssetMap = {};
  for (const a of amount) out[a.unit] = (out[a.unit] ?? 0n) + BigInt(a.quantity);
  return out;
}

function adjust(assets: AssetMap, unit: string, delta: bigint): AssetMap {
  const next = { ...assets };
  const q = (next[unit] ?? 0n) + delta;
  if (q < 0n) throw new Error(`Insufficient ${unit} in the operation UTxO`);
  if (q === 0n) delete next[unit];
  else next[unit] = q;
  return next;
}

// ------------------------------------------------------------ datum codecs ---

export function encodeDatum(d: InvoiceDatum) {
  return mConStr0([
    mPubKeyAddress(d.producerPkh, d.producerStakeHash),
    mVerificationKey(d.buyerPkh),
    d.invoiceAmount,
    d.financingAmount,
    d.totalContributed,
    d.fundingDeadline,
    d.dueDate,
    d.invoiceHash,
    d.deliveryHash,
    d.tokensRemaining,
    mConStr(STATUSES.indexOf(d.status), []),
  ]);
}

type PlutusJson = { constructor?: number | bigint; fields?: PlutusJson[]; int?: bigint | number | string; bytes?: string };

const int = (x: PlutusJson): bigint => {
  if (x.int === undefined) throw new Error("Malformed datum: expected an integer");
  return BigInt(x.int);
};
const bytes = (x: PlutusJson): string => {
  if (x.bytes === undefined) throw new Error("Malformed datum: expected bytes");
  return x.bytes;
};

/** Decode an inline datum (CBOR hex) into an InvoiceDatum. Throws if it is not one. */
export function decodeDatum(cbor: string): InvoiceDatum {
  const root = deserializeDatum(cbor) as unknown as PlutusJson;
  const f = root.fields;
  if (Number(root.constructor) !== 0 || !f || f.length !== 11) throw new Error("Not an InvoiceDatum");
  const addr = f[0].fields!;
  const payment = addr[0];
  if (Number(payment.constructor) !== 0) throw new Error("Producer must be a key address");
  const stakeOpt = addr[1];
  // Option: Some = constructor 0, None = constructor 1. Some(Inline(VerificationKey(h))).
  let stake: string | undefined;
  if (Number(stakeOpt.constructor) === 0) stake = bytes(stakeOpt.fields![0].fields![0].fields![0]);
  const status = STATUSES[Number(f[10].constructor)];
  if (!status) throw new Error("Unknown status");
  return {
    producerPkh: bytes(payment.fields![0]),
    producerStakeHash: stake,
    buyerPkh: bytes(f[1].fields![0]),
    invoiceAmount: int(f[2]),
    financingAmount: int(f[3]),
    totalContributed: int(f[4]),
    fundingDeadline: int(f[5]),
    dueDate: int(f[6]),
    invoiceHash: bytes(f[7]),
    deliveryHash: bytes(f[8]),
    tokensRemaining: int(f[9]),
    status,
  };
}

/** Key hashes of a bech32 payment address. */
export function addressKeys(address: string): { pkh: string; stake?: string } {
  const a = deserializeAddress(address);
  if (!a.pubKeyHash) throw new Error(`Address has no payment key hash: ${address}`);
  return { pkh: a.pubKeyHash, stake: a.stakeCredentialHash || undefined };
}

// ---------------------------------------------------------------- contract ---

type TransitionOptions = {
  buyer?: boolean;
  /** Must happen before the funding deadline. */
  before?: boolean;
  /** Mint (positive) or burn (negative) participation tokens. */
  mintShares?: bigint;
  /** Valid only after this POSIX ms (refunds). */
  from?: number;
  extra?: TxPart[];
};

export class InvoiceFiContract {
  readonly provider: ChainProvider;
  readonly wallet: TxWallet;
  readonly builder: TxBuilder;
  readonly tusdPolicyId: string;
  readonly verifierKeyHash: string;
  readonly scriptCode: string;
  /** Script hash = policy id of the state NFT and participation tokens. */
  readonly policyId: string;
  readonly scriptAddress: string;
  private readonly networkId: number;

  constructor(input: InvoiceFiInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.tusdPolicyId = input.tusdPolicyId;
    this.verifierKeyHash = input.verifierKeyHash;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    const validators = input.validators ?? getBundledValidators();
    // Parameters: tusd_policy (ByteArray), verifier (Credential = VerificationKey(hash)).
    this.scriptCode = applyParamsToScript(
      validators.invoice,
      [builtinByteString(this.tusdPolicyId), conStr0([builtinByteString(this.verifierKeyHash)])],
      "JSON",
    );
    this.policyId = resolveScriptHash(this.scriptCode, LANGUAGE_VERSION);
    this.scriptAddress = this.builder.scriptAddress({ code: this.scriptCode, version: LANGUAGE_VERSION });
    // Testnets (preview, preprod, devnet) share network id 0.
    this.networkId = this.scriptAddress.startsWith("addr_test") ? 0 : 1;
  }

  /** Unit (policy id + hex name) of tUSD. */
  get tusdUnit(): string {
    return this.tusdPolicyId + TUSD_NAME_HEX;
  }

  private script() {
    return { code: this.scriptCode, version: LANGUAGE_VERSION };
  }

  // -- reading ---------------------------------------------------------------

  /** Turn a UTxO at the script address into an Operation, or undefined if it is not one. */
  parseOperation(utxo: UTxO): Operation | undefined {
    const cbor = utxo.output.plutusData;
    if (!cbor) return undefined;
    const nftPrefixHex = this.policyId + stringToHex(NFT_PREFIX);
    const nftAsset = utxo.output.amount.find((a) => a.unit.startsWith(nftPrefixHex) && a.quantity === "1");
    if (!nftAsset) return undefined;
    let datum: InvoiceDatum;
    try {
      datum = decodeDatum(cbor);
    } catch {
      return undefined;
    }
    const nftName = nftAsset.unit.slice(this.policyId.length);
    const shareName = shareNameFor(nftName);
    const tusd = utxo.output.amount.find((a) => a.unit === this.tusdUnit);
    return {
      nftName,
      shareName,
      nftUnit: this.policyId + nftName,
      shareUnit: this.policyId + shareName,
      datum,
      tusdBalance: tusd ? BigInt(tusd.quantity) : 0n,
      utxo,
    };
  }

  /** All live operations (UTxOs holding a state NFT at the script address). */
  async listOperations(): Promise<Operation[]> {
    const utxos = await this.provider.fetchAddressUTxOs(this.scriptAddress);
    return utxos.map((u) => this.parseOperation(u)).filter((o): o is Operation => o !== undefined);
  }

  /** The operation produced by a transaction (tests and the UI right after submit). */
  async operationFromTx(txHash: string): Promise<Operation | undefined> {
    const utxos = await this.provider.fetchUTxOs(txHash);
    for (const u of utxos) {
      if (u.output.address !== this.scriptAddress) continue;
      const op = this.parseOperation(u);
      if (op) return op;
    }
    return undefined;
  }

  /** tUSD balance of an address, in base units. */
  async tusdBalanceOf(address: string): Promise<bigint> {
    const utxos = await this.provider.fetchAddressUTxOs(address);
    return utxos.reduce(
      (sum, u) =>
        sum + u.output.amount.filter((a) => a.unit === this.tusdUnit).reduce((s, a) => s + BigInt(a.quantity), 0n),
      0n,
    );
  }

  // -- co-signing (the verifier's side of `createOperation`) --------------------------

  /**
   * Read a creation transaction as the verifier would before signing it: what it mints, the
   * datum it locks and which keys have signed so far. Nothing is trusted from the sender: the
   * inputs are looked up on chain and the output is parsed with the same code as any operation.
   */
  async reviewCreation(partialTx: string): Promise<{
    operation: Operation;
    signedBy: string[];
    missing: string[];
    mintsExactlyOneNft: boolean;
  }> {
    const built = await this.builder.fromCbor(partialTx);
    let operation: Operation | undefined;
    for (const o of built.outputs) {
      const u = toMeshUtxo(o) as unknown as UTxO;
      if (u.output.address === this.scriptAddress) operation = this.parseOperation(u);
      if (operation) break;
    }
    if (!operation) throw new Error("This transaction does not create an InvoiceFi operation for this script");
    const mints = built.parts.filter((p: any) => p.type === "mint");
    return {
      operation,
      signedBy: [...(await signedKeyHashes(partialTx))],
      missing: built.missing.map((k: any) => k.keyHash as string),
      mintsExactlyOneNft: mints.length === 1,
    };
  }

  /** Add the verifier's witness to a partially signed creation and submit it. Returns the tx hash. */
  async cosignAndSubmit(partialTx: string, verifier: Signer): Promise<string> {
    const witness = await signWitnesses(verifier, partialTx);
    const full = await addWitnesses(partialTx, witness);
    return this.provider.submitTx(full);
  }

  // -- tUSD faucet -------------------------------------------------------------

  /** Mint test tUSD to the wallet. The policy is open: anyone may mint any amount (tests only). */
  mintTusd = async (amount: bigint, tusdCompiledCode?: string): Promise<BuiltTx> =>
    this.builder.build(
      [
        mint.plutus({
          script: { code: tusdScript(tusdCompiledCode), version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([]) },
          assets: { [TUSD_NAME_HEX]: amount },
        }),
      ],
      { payer: this.wallet },
    );

  // -- the protocol ---------------------------------------------------------------

  /**
   * Create an operation. The transaction requires TWO signatures: the producer's and the
   * verifier's. Build it, sign it with the producer's wallet (`built.sign()` signs partially),
   * then give `built.partialTx` to the verifier: `cosign(partialTx, verifierSigner)`.
   * The wallet that builds must be the producer's.
   */
  createOperation = async (p: CreateParams): Promise<{ built: BuiltTx; nftName: string }> => {
    const producer = addressKeys(p.producerAddress);
    const buyer = addressKeys(p.buyerAddress);
    // The seed is a UTxO of the paying wallet; its out-ref names the NFT.
    const { utxos } = await this.builder.readPayer(this.wallet);
    const seed = utxos.find((u) => u.outputIndex <= 255);
    if (!seed) throw new Error("No wallet UTxO with output index <= 255 to use as seed");
    const nftName = nftNameFor(seed.txHash, seed.outputIndex);
    const datum: InvoiceDatum = {
      producerPkh: producer.pkh,
      producerStakeHash: producer.stake,
      buyerPkh: buyer.pkh,
      invoiceAmount: p.invoiceAmount,
      financingAmount: p.financingAmount,
      totalContributed: 0n,
      fundingDeadline: BigInt(p.fundingDeadline),
      dueDate: BigInt(p.dueDate),
      invoiceHash: p.invoiceHash,
      deliveryHash: p.deliveryHash,
      tokensRemaining: 0n,
      status: "PendingAcceptance",
    };
    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: seed, label: "seed" }),
        mint.plutus({
          script: this.script(),
          redeemer: { data: mConStr0([mConStr0([seed.txHash, seed.outputIndex])]) },
          assets: { [nftName]: 1n },
        }),
        output({
          address: this.scriptAddress,
          value: { [this.policyId + nftName]: 1n },
          datum: { type: "inline", data: encodeDatum(datum) },
          label: "operation",
        }),
        guard.pubKey({ keyHash: this.verifierKeyHash }),
        guard.pubKey({ keyHash: producer.pkh }),
      ],
      { payer: this.wallet },
    );
    return { built, nftName };
  };

  /** Buyer acknowledges the delivery and commits to pay. Before the funding deadline. */
  accept = async (op: Operation): Promise<BuiltTx> =>
    this.transition(op, "Accept", { status: "Open" }, {}, { buyer: true, before: true });

  /** Investor deposits `amount` tUSD (base units) and receives that many participation tokens. */
  contribute = async (op: Operation, amount: bigint): Promise<BuiltTx> => {
    if (amount <= 0n) throw new Error("Amount must be positive");
    if (op.datum.totalContributed + amount > op.datum.financingAmount) {
      throw new Error("The contribution exceeds the remaining amount to finance");
    }
    return this.transition(
      op,
      "Contribute",
      {
        totalContributed: op.datum.totalContributed + amount,
        tokensRemaining: op.datum.tokensRemaining + amount,
      },
      { [this.tusdUnit]: amount },
      { before: true, mintShares: amount },
    );
  };

  /** Anyone: release the financed amount to the producer once the target is complete. */
  disburse = async (op: Operation): Promise<BuiltTx> => {
    const { financingAmount } = op.datum;
    const producerAddress = serializeAddressObj(
      pubKeyAddress(op.datum.producerPkh, op.datum.producerStakeHash),
      this.networkId,
    );
    return this.transition(
      op,
      "Disburse",
      { status: "Funded" },
      { [this.tusdUnit]: -financingAmount },
      {
        extra: [
          output({
            address: producerAddress,
            value: { [this.tusdUnit]: financingAmount },
            label: "producer",
          }),
        ],
      },
    );
  };

  /** Buyer deposits the full invoice amount (late payment is allowed). */
  repay = async (op: Operation): Promise<BuiltTx> =>
    this.transition(
      op,
      "Repay",
      { status: "Repaid" },
      { [this.tusdUnit]: op.datum.invoiceAmount },
      { buyer: true },
    );

  /** Holder burns `k` participation tokens and collects floor(funds * k / outstanding). */
  claim = async (op: Operation, k: bigint): Promise<BuiltTx> => this.redeem(op, k, "Claim");

  /** After the funding deadline, if the target was missed, a holder recovers the contribution. */
  refund = async (op: Operation, k: bigint): Promise<BuiltTx> => this.redeem(op, k, "Refund");

  /** Producer closes an operation without contributions (burns the state NFT). */
  cancel = async (op: Operation): Promise<BuiltTx> =>
    this.builder.build(
      [
        spend.plutus({
          utxo: op.utxo,
          script: this.script(),
          redeemer: { data: mConStr(ACTION.Cancel, []) },
          datum: "inline",
          label: "operation",
        }),
        mint.plutus({
          script: this.script(),
          redeemer: { data: mConStr1([]) },
          assets: { [op.nftName]: -1n },
        }),
        guard.pubKey({ keyHash: op.datum.producerPkh }),
      ],
      { payer: this.wallet },
    );

  // -- internals ---------------------------------------------------------------------

  private async redeem(op: Operation, k: bigint, action: "Claim" | "Refund"): Promise<BuiltTx> {
    const d = op.datum;
    if (k <= 0n || k > d.tokensRemaining) throw new Error("Invalid number of participation tokens");
    const from = action === "Refund" ? Number(d.fundingDeadline) + 1 : undefined;
    if (k === d.tokensRemaining) {
      // The last holder takes everything left and closes the operation.
      const parts: TxPart[] = [
        spend.plutus({
          utxo: op.utxo,
          script: this.script(),
          redeemer: { data: mConStr(ACTION[action], []) },
          datum: "inline",
          label: "operation",
        }),
        mint.plutus({
          script: this.script(),
          redeemer: { data: mConStr1([]) },
          assets: { [op.nftName]: -1n, [op.shareName]: -k },
        }),
      ];
      if (from !== undefined) parts.push(validity({ from }));
      return this.builder.build(parts, { payer: this.wallet });
    }
    const payout = shareOf(op.tusdBalance, k, d.tokensRemaining);
    const next: Partial<InvoiceDatum> =
      action === "Claim"
        ? { tokensRemaining: d.tokensRemaining - k }
        : { totalContributed: d.totalContributed - k, tokensRemaining: d.tokensRemaining - k };
    return this.transition(op, action, next, { [this.tusdUnit]: -payout }, { mintShares: -k, from });
  }

  /** Spend the operation UTxO and recreate it with the new datum and the asset deltas. */
  private async transition(
    op: Operation,
    action: ActionName,
    datumChange: Partial<InvoiceDatum>,
    deltas: AssetMap,
    opts: TransitionOptions,
  ): Promise<BuiltTx> {
    let value = toAssets(op.utxo.output.amount);
    for (const [unit, delta] of Object.entries(deltas)) value = adjust(value, unit, delta);
    // The first tUSD deposit adds a token to the UTxO, which raises its minimum ADA. The
    // validator lets ADA grow (never shrink), so keep a comfortable floor; the actor pays it.
    if ((value.lovelace ?? 0n) < MIN_OPERATION_LOVELACE) value = { ...value, lovelace: MIN_OPERATION_LOVELACE };
    const next: InvoiceDatum = { ...op.datum, ...datumChange };
    const parts: TxPart[] = [
      spend.plutus({
        utxo: op.utxo,
        script: this.script(),
        redeemer: { data: mConStr(ACTION[action], []) },
        datum: "inline",
        label: "operation",
      }),
      output({
        address: this.scriptAddress,
        value,
        datum: { type: "inline", data: encodeDatum(next) },
        label: "operation",
      }),
    ];
    if (opts.mintShares !== undefined) {
      parts.push(
        mint.plutus({
          script: this.script(),
          redeemer: { data: mConStr1([]) },
          assets: { [op.shareName]: opts.mintShares },
        }),
      );
    }
    if (opts.buyer) parts.push(guard.pubKey({ keyHash: op.datum.buyerPkh }));
    if (opts.before) {
      parts.push(validity({ until: Number(op.datum.fundingDeadline) - DEADLINE_MARGIN_MS }));
    }
    if (opts.from !== undefined) parts.push(validity({ from: opts.from }));
    if (opts.extra) parts.push(...opts.extra);
    return this.builder.build(parts, { payer: this.wallet });
  }
}

/** Applied (CBOR) tUSD policy script. It has no parameters. */
export function tusdScript(compiledCode?: string): string {
  const code = compiledCode ?? getBundledValidators().tusd;
  return applyParamsToScript(code, [], "JSON");
}

/** Policy id of the tUSD token. */
export function tusdPolicyId(compiledCode?: string): string {
  return resolveScriptHash(tusdScript(compiledCode), LANGUAGE_VERSION);
}

// Re-exported so a frontend or script only needs this package for co-signing.
export { addWitnesses, signWitnesses };

/**
 * Resolve once the provider can see the transaction on chain. Polls `fetchTxInfo` (the provider's
 * `onTxConfirmed` is callback-style and its retry budget varies between providers).
 */
export async function waitForTx(provider: ChainProvider, txHash: string, timeoutMs = 240_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const info = await provider.fetchTxInfo(txHash);
      if (info) return;
    } catch {
      // Not indexed yet: keep polling.
    }
    if (Date.now() > deadline) throw new Error(`Transaction ${txHash} was not confirmed in time`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}
