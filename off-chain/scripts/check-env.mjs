// Checks ../.env without printing any secret: per wallet, the word count, which positions are not
// BIP-39 words, and whether the checksum is valid. Run: npm run check-env
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import dotenv from "dotenv";

const require = createRequire(import.meta.url);
const bip39 = require("bip39");
if (!existsSync("../.env")) {
  console.error("../.env not found (run this from the off-chain folder).");
  process.exit(1);
}
dotenv.config({ path: "../.env" });
console.log("CARDANO_NETWORK =", process.env.CARDANO_NETWORK);
const words = new Set(bip39.wordlists.english);
let bad = 0;
for (const role of ["VERIFIER", "PRODUCER", "BUYER", "INVESTOR1", "INVESTOR2", "INVESTOR3"]) {
  const raw = process.env[`${role}_MNEMONIC`] ?? "";
  const list = raw.trim().split(/\s+/).filter(Boolean);
  const unknown = list.map((w, i) => (words.has(w) ? 0 : i + 1)).filter(Boolean);
  const oddChars = /[^a-z\s]/.test(raw);
  const checksum = unknown.length === 0 && bip39.validateMnemonic(list.join(" "));
  const ok = list.length === 24 && unknown.length === 0 && checksum;
  if (!ok) bad++;
  console.log(
    `${role.padEnd(10)} words=${list.length}` +
      (unknown.length ? ` NOT-BIP39 at positions: ${unknown.join(",")}` : "") +
      (oddChars ? " (has characters other than a-z/spaces)" : "") +
      (unknown.length === 0 && list.length > 0 && !checksum ? " CHECKSUM INVALID (a word is wrong, missing, repeated or out of order)" : "") +
      (ok ? " OK" : " <-- FIX"),
  );
}
process.exit(bad ? 1 : 0);
