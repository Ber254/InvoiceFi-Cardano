import { describe, expect, it } from "vitest";
import { MeshWallet } from "@meshsdk/core";

import {
  InvoiceFiContract,
  parseTusd,
  sha256Hex,
  waitForTx,
  tusdPolicyId,
} from "./contract.js";
import { createProvider, keyHashOf, loadEnv, resolveNetwork, walletFromMnemonic } from "./node.js";

// Full protocol lifecycle against a local Yaci devnet. Self-skips when INDEXER_URL is
// not set, so `just test` stays green on machines without a devnet.
// Every actor is a fresh random wallet, funded from the devnet faucet.

const loaded = loadEnv();
const env = loaded.ok ? loaded.env : undefined;
const devnet = env?.provider.kind === "yaci";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Sendable = { sign(...a: any[]): Promise<unknown>; submit(): Promise<unknown>; awaitInclusion(...a: any[]): Promise<unknown> };

describe.skipIf(!devnet)("InvoiceFi on a Yaci devnet", () => {
  it(
    "runs the full lifecycle and the refund path",
    async () => {
      const provider = createProvider(env!.provider);
      const network = await resolveNetwork(env!, provider);
      const mk = async () => {
        const w = await walletFromMnemonic(provider, env!.networkId, MeshWallet.brew() as string[]);
        const addr = await w.getChangeAddress();
        await (provider as any).addressTopup(addr, "1000");
        return { w, addr };
      };
      // Sequential: concurrent faucet top-ups race on the same faucet UTxO.
      const actors = [];
      for (let k = 0; k < 6; k++) {
        actors.push(await mk());
        await sleep(2500);
      }
      const [verifier, producer, buyer, i1, i2, i3] = actors;
      const verifierKey = await keyHashOf(verifier.w);
      const contractFor = (w: MeshWallet) =>
        new InvoiceFiContract({
          provider,
          network,
          wallet: w,
          tusdPolicyId: tusdPolicyId(),
          verifierKeyHash: verifierKey,
        });
      const send = async (built: Sendable) => {
        await built.sign();
        // Yaci does not report script validity, so `awaitInclusion()` refuses; poll the tx instead.
        await built.submit();
        await waitForTx(provider, built.txHash);
      };
      const cp = contractFor(producer.w);
      const cb = contractFor(buyer.w);
      const ci = [contractFor(i1.w), contractFor(i2.w), contractFor(i3.w)];
      const inv = [i1, i2, i3];

      // tUSD for the buyer (to repay) and the investors.
      await send(await cb.mintTusd(parseTusd("10000")));
      const contrib = ["3000", "2500", "3000"].map(parseTusd);
      for (let k = 0; k < 3; k++) await send(await ci[k].mintTusd(contrib[k]));

      const create = async (deadlineMs: number) => {
        const now = Date.now();
        const { built, nftName } = await cp.createOperation({
          producerAddress: producer.addr,
          buyerAddress: buyer.addr,
          invoiceAmount: parseTusd("10000"),
          financingAmount: parseTusd("8500"),
          fundingDeadline: now + deadlineMs,
          dueDate: now + deadlineMs + 60_000,
          invoiceHash: await sha256Hex(new TextEncoder().encode(`invoice-${now}`)),
          deliveryHash: await sha256Hex(new TextEncoder().encode(`delivery-${now}`)),
        });
        // Producer signs, then the verifier co-signs the partial transaction.
        await built.sign();
        const review = await cp.reviewCreation(built.partialTx);
        expect(review.operation.nftName).toBe(nftName);
        expect(review.operation.datum.status).toBe("PendingAcceptance");
        expect(review.signedBy).toContain(await keyHashOf(producer.w));
        expect(review.signedBy).not.toContain(verifierKey);
        const txHash = await contractFor(verifier.w).cosignAndSubmit(built.partialTx, verifier.w as any);
        await waitForTx(provider, txHash);
        // The indexer can lag a moment behind confirmation: retry the read.
        let op;
        for (let t = 0; t < 30 && !op; t++) {
          op = await cp.operationFromTx(txHash).catch(() => undefined);
          if (!op) await sleep(1000);
        }
        expect(op?.nftName).toBe(nftName);
        expect(op?.datum.status).toBe("PendingAcceptance");
        return op!;
      };
      // Wait until the indexer shows the operation's NEW UTxO (it lags behind confirmation).
      const reread = async (c: InvoiceFiContract, prev: { nftName: string; utxo: { input: { txHash: string } } }) => {
        for (let t = 0; t < 40; t++) {
          const op = (await c.listOperations()).find((o) => o.nftName === prev.nftName);
          if (op && op.utxo.input.txHash !== prev.utxo.input.txHash) return op;
          await sleep(1000);
        }
        throw new Error("operation did not advance");
      };

      // ---------------- happy path ----------------
      let op = await create(180_000);
      await send(await cb.accept(op));
      op = await reread(cp, op);
      expect(op.datum.status).toBe("Open");
      for (let k = 0; k < 3; k++) {
        await send(await ci[k].contribute(op, contrib[k]));
        op = await reread(cp, op);
      }
      expect(op.datum.totalContributed).toBe(parseTusd("8500"));
      await send(await cp.disburse(op));
      op = await reread(cp, op);
      expect(op.datum.status).toBe("Funded");
      expect(await cp.tusdBalanceOf(producer.addr)).toBe(parseTusd("8500"));
      await send(await cb.repay(op));
      op = await reread(cp, op);
      expect(op.datum.status).toBe("Repaid");
      expect(op.tusdBalance).toBe(parseTusd("10000"));
      for (let k = 0; k < 3; k++) {
        await send(await ci[k].claim(op, contrib[k]));
        if (k < 2) op = await reread(cp, op);
      }
      // Investors together received the whole 10,000 (the last one took the remainder).
      const sumInvestors = async () => {
        let t = 0n;
        for (let k = 0; k < 3; k++) t += await ci[k].tusdBalanceOf(inv[k].addr);
        return t;
      };
      let total = await sumInvestors();
      for (let t = 0; t < 30 && total !== parseTusd("10000"); t++) {
        await sleep(1000);
        total = await sumInvestors();
      }
      expect(total).toBe(parseTusd("10000"));
      for (let t = 0; t < 30 && (await cp.listOperations()).some((o) => o.nftName === op.nftName); t++) await sleep(1000);
      expect((await cp.listOperations()).find((o) => o.nftName === op.nftName)).toBeUndefined();

      // ---------------- refund path ----------------
      let rf = await create(45_000);
      await send(await cb.accept(rf));
      rf = await reread(cp, rf);
      await send(await ci[0].contribute(rf, contrib[0]));
      rf = await reread(cp, rf);
      await sleep(Math.max(0, Number(rf.datum.fundingDeadline) - Date.now()) + 3000);
      await expect(cp.disburse(rf)).rejects.toBeDefined();
      // The only contributor is the last holder: the refund returns everything and closes it.
      const before = await ci[0].tusdBalanceOf(inv[0].addr);
      await send(await ci[0].refund(rf, contrib[0]));
      for (let t = 0; t < 30 && (await ci[0].tusdBalanceOf(inv[0].addr)) === before; t++) await sleep(1000);
      expect((await ci[0].tusdBalanceOf(inv[0].addr)) - before).toBe(contrib[0]);
    },
    600_000,
  );
});
