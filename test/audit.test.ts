import test from "node:test";
import assert from "node:assert/strict";
import { audit } from "../src/audit.ts";
import { assessSnapshot } from "../src/snapshot.ts";

const cart = {
  merchant: "m.example",
  sku: "A",
  quantity: 1,
  currency: "USD",
  totalMinor: 4800,
};
const base = { purchaseId: "p" };
const events = [
  { ...base, seq: 1, kind: "approve", cart },
  { ...base, seq: 2, kind: "submit", cart },
  { ...base, seq: 3, kind: "receipt", orderId: "o" },
  { ...base, seq: 4, kind: "confirm", orderId: "o" },
];
const order = { ...base, orderId: "o", cart };
test("independent export joins handle duplicate deliveries and out-of-order export rows", () => {
  const result = audit([...events.toReversed(), events[1]], [order, order]);
  assert.deepEqual(result, [
    { purchaseId: "p", status: "confirmed", orders: 1, issues: [] },
  ]);
});
test("a missing or mismatched merchant record invalidates a confirmation", () => {
  for (const records of [
    [],
    [{ ...order, cart: { ...cart, totalMinor: 5400 } }],
    [{ ...order, purchaseId: "different" }],
  ]) {
    assert.ok(
      audit(events, records)
        .find((r) => r.purchaseId === "p")
        ?.issues.includes("unproven-confirmation"),
    );
  }
});
test("a receipt predating the first send cannot silently validate a later confirmation", () => {
  const [row] = audit(
    [events[0], { ...events[2], seq: 2 }, { ...events[1], seq: 3 }, events[3]],
    [order],
  );
  assert.ok(row.issues.includes("receipt-before-submit"));
});
test("missing application receipt, unauthorized cart and duplicate orders are detectable independently", () => {
  const ev = [
    events[0],
    { ...events[1], cart: { ...cart, sku: "B" } },
    { ...events[3], seq: 3 },
  ];
  const [row] = audit(ev, [order, { ...order, orderId: "o2" }]);
  for (const issue of [
    "outside-approval",
    "duplicate-order",
    "unproven-confirmation",
    "unmatched-merchant-order",
  ])
    assert.ok(row.issues.includes(issue));
});
test("merchant-only and incomplete purchases remain visible", () => {
  assert.deepEqual(audit([], [order])[0].issues, ["unmatched-merchant-order"]);
  assert.equal(audit(events.slice(0, 2), [])[0].status, "pending");
  assert.equal(
    audit(
      [...events.slice(0, 2), { ...base, kind: "handoff", seq: 3 }],
      [order],
    )[0].status,
    "review",
  );
});
test("conflicting or incomplete inputs fail explicitly", () => {
  assert.throws(
    () => audit([events[0], { ...events[0], cart: { ...cart, sku: "B" } }], []),
    /Conflicting/,
  );
  assert.throws(() => audit([events[0], events[2]], []), /Incomplete/);
  assert.throws(
    () => audit(events, [order, { ...order, cart: { ...cart, sku: "B" } }]),
    /Conflicting/,
  );
  assert.throws(
    () => audit([{ ...events[0], cart: { ...cart, totalMinor: 4.8 } }], []),
    /integer/,
  );
});
const tx = {
  id: "p",
  purchase: { type: "browser_checkout" },
  status: "completed",
  nextAction: { type: "none" },
  order: null,
};
test("completed browser checkout still requires merchant proof; response fields are not leaked", () => {
  const result = assessSnapshot({ ...tx, privateNotes: "sensitive-fixture" });
  assert.equal(result.next, "seek-merchant-proof");
  assert.ok(!JSON.stringify(result).includes("sensitive-fixture"));
  assert.equal(
    assessSnapshot({
      ...tx,
      purchase: { type: "ucp_checkout" },
      order: { outcome: "confirmed" },
    }).next,
    "order-confirmed",
  );
});
test("inconclusive and human-owned outcomes do not direct a new submission", () => {
  assert.equal(
    assessSnapshot({ ...tx, order: { outcome: "unknown" } }).next,
    "human-review",
  );
  assert.equal(
    assessSnapshot({
      ...tx,
      nextAction: { type: "payment_ready", actor: "human" },
    }).next,
    "human-review",
  );
  assert.equal(
    assessSnapshot({
      ...tx,
      status: "authorized",
      nextAction: { type: "payment_ready" },
    }).next,
    "resume-original",
  );
  for (const status of [
    "denied",
    "cancelled",
    "unexpected",
    "waiting_approval",
  ]) {
    assert.equal(
      assessSnapshot({ ...tx, status, nextAction: { type: "payment_ready" } })
        .next,
      "human-review",
    );
  }
  assert.equal(
    assessSnapshot({ ...tx, nextAction: { type: "unexpected" } }).next,
    "human-review",
  );
  assert.throws(() => assessSnapshot({}), /purchase snapshot/);
});
