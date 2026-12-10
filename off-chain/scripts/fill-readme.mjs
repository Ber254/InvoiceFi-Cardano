// Fills the PREPROD block of ../README.md from ../deployments/preprod.json (written by `npm run demo`).
import { readFileSync, writeFileSync } from "node:fs";

const file = process.argv[2] ?? "../deployments/preprod.json";
const d = JSON.parse(readFileSync(file, "utf8"));
if (d.network !== "preprod") throw new Error(`${file} is for network "${d.network}", expected preprod`);
const tx = (h) => `[\`${h}\`](https://preprod.cardanoscan.io/transaction/${h})`;
const block = `<!-- PREPROD:START -->
| Item | Value |
|---|---|
| Verifier key hash | \`${d.verifierKeyHash}\` |
| \`invoice\` script address | [\`${d.scriptAddress}\`](https://preprod.cardanoscan.io/address/${d.scriptAddress}) |
| \`invoice\` policy id (state NFT and participation tokens) | \`${d.scriptPolicyId}\` |
| \`tusd\` policy id | \`${d.tusdPolicyId}\` |
| Demo operation state NFT | \`${d.operationNft}\` |

Demo transactions (fictional data, run on preprod):

| Step | Transaction |
|---|---|
${d.steps.map((s) => `| ${s.step} | ${tx(s.txHash)} |`).join("\n")}
<!-- PREPROD:END -->`;
const readme = readFileSync("../README.md", "utf8");
const re = /<!-- PREPROD:START -->[\s\S]*?<!-- PREPROD:END -->/;
if (!re.test(readme)) throw new Error("PREPROD markers not found in README.md");
writeFileSync("../README.md", readme.replace(re, () => block));
console.log("README.md updated from", file);
