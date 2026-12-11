// Runs the whole demo story end to end, with real transactions:
//
//   GreenMed (producer) sells to PharmaLab (buyer): invoice 10,000, financing 8,500,
//   funded by three investors (3,000 / 2,500 / 3,000), verified by one verifier.
//
// Usage:  npm run demo            (reads ../.env, see ../.env.example)
//   • On a local Yaci devnet (INDEXER_URL set) it creates and funds its own wallets.
//   • On preprod it needs BLOCKFROST_API_KEY or KOIOS_API_KEY and the six *_MNEMONIC
//     wallets, funded from the preprod faucet.
// Every step prints its transaction hash; the run is saved to ../deployments/<network>.json.
import { mkdirSync, writeFileSync } from "node:fs";

import { MeshWallet } from "@meshsdk/core";

import {
  type InvoiceFiContract,
  type Operation,
  formatTusd,
  parseTusd,
  sha256Hex,
  waitForTx,
} from "./contract.js";
import {
  ROLES,
  type Role,
  contractFor,
  createProvider,
  keyHashOf,
  loadEnv,
  resolveNetwork,
  topupOnDevnet,
  walletFromMnemonic,
} from "./node.js";

const DEMO = {
  invoiceDoc:
    "FICTIONAL DEMO DOCUMENT\nInvoice GM-PL-2026-001\nSeller: GreenMed S.A. (licensed producer)\nBuyer: PharmaLab S.R.L.\nAmount: 10,000.00 tUSD\n",
  deliveryDoc:
    "FICTIONAL DEMO DOCUMENT\nDelivery note GM-PL-2026-001\nGoods: botanical extract, batch 2026-11\nReceived and accepted by PharmaLab S.R.L.\n",
  invoice: "10000",
  financing: "8500",
  contributions: ["3000", "2500", "3000"],
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (m: string) => console.log(m);
const loaded = loadEnv();
if (!loaded.ok) {
  console.error(`Missing configuration: ${loaded.missing.join(", ")}`);
  process.exit(1);
}
const env = loaded.env;
const isDevnet = env.provider.kind === "yaci";
const steps: { step: string; txHash: string }[] = [];

const provider = createProvider(env.provider);
const network = await resolveNetwork(env, provider);

// ---- wallets ----
const wallets = {} as Record<Role, MeshWallet>;
for (const role of ROLES) {
  let words = env.mnemonics[role];
  if (!words) {
    if (!isDevnet) {
      console.error(`${role.toUpperCase()}_MNEMONIC is not set (needed on ${env.network}). See .env.example.`);
      process.exit(1);
    }
    words = MeshWallet.brew() as string[];
  }
  wallets[role] = await walletFromMnemonic(provider, env.networkId, words);
}
const addr = {} as Record<Role, string>;
for (const role of ROLES) addr[role] = await wallets[role].getChangeAddress();

if (isDevnet) {
  for (const role of ROLES) {
    await topupOnDevnet(provider, addr[role], "1000");
    await sleep(2500);
  }
} else {
  for (const role of ROLES) {
    if (role === "verifier") continue; // only adds a signature; the producer pays the fees
    const ada = (await provider.fetchAddressUTxOs(addr[role])).reduce(
      (s, u) => s + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0),
      0n,
    );
    if (ada < 20_000_000n) {
      console.error(`${role} (${addr[role]}) holds ${ada / 1_000_000n} ADA; fund it from the preprod faucet (needs >= 20).`);
      process.exit(1);
    }
  }
}

const verifierKey = await keyHashOf(wallets.verifier);
if (process.env.VERIFIER_KEY_HASH && process.env.VERIFIER_KEY_HASH !== verifierKey) {
  console.error(`VERIFIER_KEY_HASH (${process.env.VERIFIER_KEY_HASH}) does not match VERIFIER_MNEMONIC (${verifierKey}).`);
  process.exit(1);
}
const c = {} as Record<Role, InvoiceFiContract>;
for (const role of ROLES) {
  c[role] = contractFor({ provider, network, wallet: wallets[role], verifierKeyHash: verifierKey });
}
const any = c.producer;
log(`Network        ${isDevnet ? "local devnet" : env.network}`);
log(`Script address ${any.scriptAddress}`);
log(`Script policy  ${any.policyId}`);
log(`tUSD policy    ${any.tusdPolicyId}`);

async function send(label: string, built: { sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string }) {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  steps.push({ step: label, txHash: built.txHash });
  log(`✓ ${label.padEnd(34)} ${built.txHash}`);
}

async function reread(prev: Operation): Promise<Operation> {
  for (let t = 0; t < 60; t++) {
    const op = (await any.listOperations()).find((o) => o.nftName === prev.nftName);
    if (op && op.utxo.input.txHash !== prev.utxo.input.txHash) return op;
    await sleep(2000);
  }
  throw new Error("The indexer did not show the new state of the operation");
}

// ---- tUSD for buyer and investors ----
const contrib = DEMO.contributions.map(parseTusd);
await send("Mint 10,000 tUSD (buyer)", await c.buyer.mintTusd(parseTusd(DEMO.invoice)));
const inv: Role[] = ["investor1", "investor2", "investor3"];
for (let k = 0; k < 3; k++) await send(`Mint ${DEMO.contributions[k]} tUSD (${inv[k]})`, await c[inv[k]].mintTusd(contrib[k]));

// ---- create (producer + verifier) ----
const fundingMin = Number(process.env.DEMO_FUNDING_MINUTES ?? (isDevnet ? 3 : 8));
const now = Date.now();
const enc = new TextEncoder();
const { built: createTx, nftName } = await c.producer.createOperation({
  producerAddress: addr.producer,
  buyerAddress: addr.buyer,
  invoiceAmount: parseTusd(DEMO.invoice),
  financingAmount: parseTusd(DEMO.financing),
  fundingDeadline: now + fundingMin * 60_000,
  dueDate: now + (fundingMin + 10) * 60_000,
  invoiceHash: await sha256Hex(enc.encode(DEMO.invoiceDoc)),
  deliveryHash: await sha256Hex(enc.encode(DEMO.deliveryDoc)),
});
await createTx.sign(); // producer signs first, then the verifier co-signs
const review = await c.verifier.reviewCreation(createTx.partialTx);
log(`  verifier reviews: ${formatTusd(review.operation.datum.invoiceAmount)} invoice, signed by ${review.signedBy.length} key(s)`);
const createHash = await c.verifier.cosignAndSubmit(createTx.partialTx, wallets.verifier as never);
await waitForTx(provider, createHash);
steps.push({ step: "Create operation (producer + verifier)", txHash: createHash });
log(`✓ ${"Create operation".padEnd(34)} ${createHash}`);

let op: Operation | undefined;
for (let t = 0; t < 60 && !op; t++) {
  op = (await any.listOperations()).find((o) => o.nftName === nftName);
  if (!op) await sleep(2000);
}
if (!op) throw new Error("Created operation not visible yet");

// ---- accept, fund, disburse ----
await send("Accept (buyer)", await c.buyer.accept(op));
op = await reread(op);
for (let k = 0; k < 3; k++) {
  await send(`Contribute ${DEMO.contributions[k]} (${inv[k]})`, await c[inv[k]].contribute(op, contrib[k]));
  op = await reread(op);
}
await send("Disburse financing to producer", await c.producer.disburse(op));
op = await reread(op);

// ---- repay, claim ----
await send("Repay 10,000 (buyer)", await c.buyer.repay(op));
op = await reread(op);
for (let k = 0; k < 3; k++) {
  const before = await c[inv[k]].tusdBalanceOf(addr[inv[k]]);
  await send(`Claim (${inv[k]})`, await c[inv[k]].claim(op, contrib[k]));
  if (k < 2) op = await reread(op);
  // The indexer lags behind confirmation: wait until the payout shows up.
  let after = before;
  for (let t = 0; t < 30 && after === before; t++) {
    await sleep(2000);
    after = await c[inv[k]].tusdBalanceOf(addr[inv[k]]);
  }
  log(`    ${inv[k]} received ${formatTusd(after - before)} tUSD`);
}

mkdirSync("../deployments", { recursive: true });
writeFileSync(
  `../deployments/${env.provider.kind === "yaci" ? "devnet" : env.network}.json`,
  JSON.stringify(
    {
      network: env.network,
      scriptAddress: any.scriptAddress,
      scriptPolicyId: any.policyId,
      tusdPolicyId: any.tusdPolicyId,
      verifierKeyHash: verifierKey,
      operationNft: any.policyId + nftName,
      steps,
    },
    null,
    2,
  ) + "\n",
);
log("\nDone. Saved to deployments/.");
