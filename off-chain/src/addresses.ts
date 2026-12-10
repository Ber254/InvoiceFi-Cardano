// Prints the script address and policy ids for a verifier key hash. No chain access needed:
// they are pure functions of the compiled validators and their parameters.
//   VERIFIER_KEY_HASH=<56 hex> CARDANO_NETWORK=preprod npm run addresses
import { InvoiceFiContract, tusdPolicyId } from "./contract.js";
import { loadEnv } from "./node.js";

const loaded = loadEnv();
const network = loaded.ok ? loaded.env.network : "preprod";
const verifier = (process.env.VERIFIER_KEY_HASH ?? "").trim();
if (!/^[0-9a-f]{56}$/.test(verifier)) {
  console.error("Set VERIFIER_KEY_HASH to the verifier's payment key hash (56 hex chars).");
  process.exit(1);
}
const c = new InvoiceFiContract({
  provider: {} as never,
  network,
  wallet: {} as never,
  tusdPolicyId: tusdPolicyId(),
  verifierKeyHash: verifier,
});
console.log(JSON.stringify({ network, verifierKeyHash: verifier, scriptAddress: c.scriptAddress, scriptPolicyId: c.policyId, tusdPolicyId: c.tusdPolicyId }, null, 2));
