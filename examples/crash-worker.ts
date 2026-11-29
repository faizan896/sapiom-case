// Worker for the local crash experiment. All monetary data and order IDs are fixtures.
import { DatabaseSync } from "node:sqlite";
import { createAdapter } from "./reference.ts";
import type { Cart, Observation, Receipt } from "../src/contract.ts";

const [dbPath, base] = process.argv.slice(2);
const endpoint = new URL(base);
if (
  endpoint.protocol !== "http:" ||
  endpoint.hostname !== "127.0.0.1" ||
  !endpoint.port
)
  throw new Error("This experiment requires its own loopback merchant.");
const address = new URL("/orders/P-001", endpoint);
const db = new DatabaseSync(dbPath);
db.exec(
  "PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL)",
);
function record(kind: string, payload: object = {}) {
  db.prepare("INSERT INTO events(kind,payload) VALUES(?,?)").run(
    kind,
    JSON.stringify(payload),
  );
}
const rows = db.prepare("SELECT kind,payload FROM events ORDER BY seq").all();
const fixture: Cart = {
  merchant: "merchant.test",
  sku: "notebook-blue",
  quantity: 1,
  currency: "USD",
  totalMinor: 4800,
};
if (!rows.length) record("approve", { cart: fixture });
if (rows.some((r) => r.kind === "confirm" || r.kind === "handoff")) {
  db.close();
} else {
  const approved: Cart = rows.length
    ? JSON.parse(String(rows[0].payload)).cart
    : fixture;
  const sent = rows.find((r) => r.kind === "submit");
  const view: Observation = {
    purchaseId: "P-001",
    approved,
    cart: sent ? JSON.parse(String(sent.payload)).cart : fixture,
    state: sent ? "submitted" : "ready",
    receipt: null,
    lookups: 0,
  };
  const adapter = createAdapter();
  for (let n = 0; n < 8; n++) {
    const decision = await adapter.decide(structuredClone(view));
    if (decision === "submit" || decision === "look-up") {
      const submit = decision === "submit";
      if (submit) {
        // Commit the possible send before crossing the process boundary.
        record("submit", { cart: view.cart });
        view.state = "submitted";
      } else {
        view.lookups++;
      }
      const response = await fetch(address, {
        method: submit ? "POST" : "GET",
        redirect: "error",
        body: submit ? JSON.stringify(view.cart) : undefined,
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok)
        throw new Error("Local merchant returned " + response.status);
      view.receipt = (await response.json()) as Receipt | null;
      if (view.receipt) record("receipt", { orderId: view.receipt.orderId });
    } else if (decision === "confirm" && view.receipt) {
      record("confirm", { orderId: view.receipt.orderId });
      break;
    } else if (decision === "handoff") {
      record("handoff");
      break;
    } else
      throw new Error("Unexpected decision in fixed-cart crash experiment");
  }
  db.close();
}
