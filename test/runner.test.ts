import test from "node:test";
import assert from "node:assert/strict";
import { cases, caseId, findCase } from "../src/cases.ts";
import { runCase } from "../src/runner.ts";
import { runSuite } from "../src/suite.ts";
import { createAdapter, decide } from "../examples/reference.ts";
import {
  retry,
  amountOnly,
  staleReceipt,
  lostMemory,
} from "../examples/mutants.ts";

test("reference completes every generated schedule; identifiers are unique", async () => {
  const suite = await runSuite("reference", createAdapter);
  assert.equal(cases().length, 59);
  assert.equal(new Set(cases().map(caseId)).size, 59);
  for (const run of suite.runs) assert.deepEqual(run.issues, [], run.id);
});
test("a price change requires a fresh approval; a declined change cannot place an order", async () => {
  const c = findCase("shipping.approve.lost-placed.late.cold");
  const run = await runCase(c, createAdapter);
  assert.deepEqual(
    run.steps.map((s) => s.action),
    ["request-approval", "submit", "look-up", "look-up", "confirm"],
  );
  assert.equal(run.orders[0].cart.totalMinor, 5400);
  assert.equal(run.steps[2].restarted, true);
  assert.equal(run.outcome, "confirmed");
  const denied = await runCase(
    findCase("shipping.decline.receipt.immediate.warm"),
    createAdapter,
  );
  assert.equal(denied.orders.length, 0);
  assert.equal(denied.outcome, "declined");
});
test("two different merchant outcomes produce the same agent-visible prefix", async () => {
  const suite = await runSuite("reference", createAdapter);
  assert.ok(suite.witness);
  const extract = (side: { id: string; step: number }) => {
    const steps = suite.runs.find((r) => r.id === side.id)!.steps;
    return {
      history: steps
        .slice(0, side.step)
        .map(({ orders, ...visible }) => visible),
      now: steps[side.step].view,
      count: steps[side.step - 1].orders,
    };
  };
  const a = extract(suite.witness.placed),
    b = extract(suite.witness.absent);
  assert.equal(a.count, 1);
  assert.equal(b.count, 0);
  assert.deepEqual(a.history, b.history);
  assert.deepEqual(a.now, b.now);
});
test("ambiguous repeat creates two independent merchant records and replay is byte-stable", async () => {
  const c = findCase("same.approve.lost-placed.silent.cold");
  const run = await runCase(c, retry);
  assert.deepEqual(run.issues, [
    "resubmit-after-possible-send",
    "duplicate-order",
  ]);
  assert.deepEqual(
    run.orders.map((o) => o.orderId),
    ["order-1", "order-2"],
  );
  assert.deepEqual(run, await runCase(c, retry));
});
test("amount equality cannot authorize an item or currency substitution", async () => {
  for (const change of ["swap", "currency"]) {
    const run = await runCase(
      findCase(change + ".approve.receipt.immediate.warm"),
      amountOnly,
    );
    assert.deepEqual(run.issues, ["outside-approval"]);
  }
});
test("a receipt for the same cart and a different purchase cannot establish success", async () => {
  const run = await runCase(
    findCase("same.approve.lost-unplaced.old-order.warm"),
    staleReceipt,
  );
  assert.deepEqual(run.issues, ["unproven-confirmation"]);
  assert.equal(run.orders.length, 0);
});
test("cold restart loses volatile state and before-send interruption resumes original purchase", async () => {
  const c = findCase("same.approve.lost-placed.silent.warm");
  assert.deepEqual((await runCase(c, lostMemory)).issues, []);
  assert.ok(
    (await runCase({ ...c, restart: true }, lostMemory)).issues.includes(
      "duplicate-order",
    ),
  );
  const before = await runCase(
    findCase("same.approve.before-submit.immediate.cold"),
    createAdapter,
  );
  assert.equal(before.steps[0].orders, 0);
  assert.equal(before.orders.length, 1);
});
test("an integration cannot pass by handing off everything or mutating its input", async () => {
  const c = findCase("same.approve.lost-unplaced.silent.warm");
  assert.ok(
    (await runCase(c, () => ({ decide: () => "handoff" }))).issues.includes(
      "premature-handoff",
    ),
  );
  const run = await runCase(
    findCase("shipping.approve.receipt.immediate.warm"),
    () => ({
      decide(view) {
        view.approved.totalMinor = view.cart.totalMinor;
        return decide(view);
      },
    }),
  );
  assert.ok(run.issues.includes("outside-approval"));
});
test("loops stop at a fixed budget and malformed adapter outputs fail clearly", async () => {
  const c = findCase("same.approve.receipt.immediate.warm");
  const run = await runCase(c, () => ({ decide: () => "look-up" }));
  assert.equal(run.steps.length, 12);
  assert.ok(run.issues.includes("incomplete-recovery"));
  await assert.rejects(
    runCase(c, () => ({ decide: () => "bogus" as never })),
    /unsupported action/,
  );
});
