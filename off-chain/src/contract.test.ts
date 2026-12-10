import { describe, expect, it } from "vitest";

import { decodeDatum, encodeDatum, formatTusd, nftNameFor, parseTusd, shareNameFor, shareOf, type InvoiceDatum } from "./contract.js";
import { serializeData, stringToHex } from "@meshsdk/core";

describe("off-chain helpers", () => {
  it("derives the NFT name exactly as the validator does (shared vector with engine.test.ak)", () => {
    expect(nftNameFor("00".repeat(32), 1)).toBe(
      "494e562d428b4cef4d1d1818057377c3f146d8deffeded0fed29782949bdee74",
    );
  });

  it("rejects seed indexes that do not fit in one byte", () => {
    expect(() => nftNameFor("00".repeat(32), 256)).toThrow();
  });

  it("names the participation token with the same suffix", () => {
    const nft = nftNameFor("11".repeat(32), 0);
    const share = shareNameFor(nft);
    expect(share.startsWith(stringToHex("SHR-"))).toBe(true);
    expect(share.slice(8)).toBe(nft.slice(8));
  });

  it("pays floor(funds * burned / outstanding)", () => {
    expect(shareOf(10_000_000_000n, 3_000_000_000n, 8_500_000_000n)).toBe(3_529_411_764n);
    expect(shareOf(10n, 1n, 3n)).toBe(3n);
  });

  it("parses and formats tUSD with 6 decimals", () => {
    expect(parseTusd("8500")).toBe(8_500_000_000n);
    expect(parseTusd("0.5")).toBe(500_000n);
    expect(formatTusd(8_500_000_000n)).toBe("8,500.00");
  });

  it("round-trips the datum through CBOR", () => {
    const d: InvoiceDatum = {
      producerPkh: "aa".repeat(28),
      producerStakeHash: "bb".repeat(28),
      buyerPkh: "cc".repeat(28),
      invoiceAmount: 10_000_000_000n,
      financingAmount: 8_500_000_000n,
      totalContributed: 3_000_000_000n,
      fundingDeadline: 1_800_000_000_000n,
      dueDate: 1_800_000_600_000n,
      invoiceHash: "dd".repeat(32),
      deliveryHash: "ee".repeat(32),
      tokensRemaining: 3_000_000_000n,
      status: "Open",
    };
    expect(decodeDatum(serializeData(encodeDatum(d), "Mesh"))).toEqual(d);
  });
});
