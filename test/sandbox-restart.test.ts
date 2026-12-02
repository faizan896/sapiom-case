import test from "node:test";
import assert from "node:assert/strict";
import { assess } from "../src/sandbox-restart.ts";

const tx = {
  id: "sandbox-id",
  purchase: {
    type: "browser_checkout",
    merchant: { origin: "https://merchant.example" },
    total: { amount: "1.00", currency: "USD" },
    revision: 1,
  },
  order: null,
  status: "authorized",
  nextAction: { type: "payment_ready" },
  payment: { placeholder: { private: "must-not-return" } },
};
test("restart observations require the original authorized browser purchase", () => {
  for (const phase of ["before", "resume"] as const) {
    const o = assess(tx, tx.id, phase);
    assert.equal(o.action, "payment_ready");
    assert.ok(!JSON.stringify(o).includes("must-not-return"));
    for (const change of [
      { id: "other" },
      { purchase: { ...tx.purchase, type: "ucp_checkout" } },
      { order: {} },
      { status: "cancelled" },
      { nextAction: { type: "payment_submitted" } },
      { nextAction: { type: "payment_ready", actor: "human" } },
    ]) {
      assert.throws(() => assess({ ...tx, ...change }, tx.id, phase));
    }
  }
});
test("only a completed relay can be recorded as the post-submit state", () => {
  assert.throws(() => assess(tx, tx.id, "after"));
  assert.throws(() => assess({ ...tx, status: "completed" }, tx.id, "after"));
  const o = assess(
    { ...tx, status: "completed", nextAction: { type: "none" } },
    tx.id,
    "after",
  );
  assert.equal(o.status, "completed");
});
const ucp = {
  ...tx,
  purchase: { ...tx.purchase, type: "ucp_checkout" },
  order: { outcome: "not_confirmed" },
};
test("a UCP purchase must be ready and unconfirmed before and after restart", () => {
  for (const phase of ["before", "resume"] as const) {
    const o = assess(ucp, ucp.id, phase);
    assert.equal(o.type, "ucp_checkout");
    assert.equal(o.order, "not_confirmed");
    for (const change of [
      { order: null },
      { order: {} },
      { order: { outcome: "confirmed" } },
      { nextAction: { type: "payment_submitted" } },
    ])
      assert.throws(() => assess({ ...ucp, ...change }, ucp.id, phase));
  }
});
test("after a UCP handoff the recorder keeps Sapiom's order outcome as observed", () => {
  assert.throws(() => assess(ucp, ucp.id, "after"));
  const submitted = assess(
    { ...ucp, nextAction: { type: "payment_submitted", actor: "none" } },
    ucp.id,
    "after",
  );
  assert.equal(submitted.order, "not_confirmed");
  const confirmed = assess(
    {
      ...ucp,
      status: "completed",
      nextAction: { type: "none" },
      order: { outcome: "confirmed" },
    },
    ucp.id,
    "after",
  );
  assert.equal(confirmed.order, "confirmed");
});
