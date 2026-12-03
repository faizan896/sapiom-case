// Reads one Sapiom transaction (GET only) and prints the safe next step.
// SAPIOM_USER_KEY=sk_test_... node --experimental-strip-types examples/sapiom-next-step/check.mjs <transactionId>
import { sapiomNextStep } from "../../src/sapiom-next-step.ts";

const key = process.env.SAPIOM_USER_KEY;
const id = process.argv[2];
if (!key?.startsWith("sk_test_") || !id) {
  console.error("Set SAPIOM_USER_KEY to a sandbox user key and pass a transaction id.");
  process.exit(1);
}
const res = await fetch(`https://api.sapiom.ai/v1/transactions/${encodeURIComponent(id)}`, {
  headers: { "x-api-key": key },
});
if (!res.ok) throw new Error(`Sapiom returned HTTP ${res.status}`);
const read = await res.json();
console.log(
  JSON.stringify({
    status: read.status,
    nextAction: { type: read.nextAction?.type, reason: read.nextAction?.reason },
    order: read.order?.outcome ?? null,
    ...sapiomNextStep(read),
  }),
);
