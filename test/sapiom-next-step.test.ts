import test from "node:test";
import assert from "node:assert/strict";
import { sapiomNextStep, type SapiomRead } from "../src/sapiom-next-step.ts";

const ucp = (nextAction: SapiomRead["nextAction"], extra: Partial<SapiomRead> = {}): SapiomRead => ({
  status: "authorized",
  purchase: { type: "ucp_checkout" },
  order: { outcome: "not_confirmed" },
  nextAction,
  ...extra,
});

test("the two real sandbox reads", () => {
  // Run 01: card relayed with Browser Pay 0.7.0, merchant page confirmed, Sapiom order not_confirmed.
  assert.deepEqual(sapiomNextStep(ucp({ type: "payment_submitted", actor: "none" })), {
    step: "refresh_order",
    mayPay: false,
    mayStartNew: false,
    cardMayHaveGone: true,
    rule: "payment_submitted: never pay again; refresh the UCP checkout until order.outcome changes",
  });
  // Run 02: Browser Pay 0.9.0 refused checkout_mismatch; the approval later expired.
  assert.deepEqual(
    sapiomNextStep(ucp({ type: "closed", actor: "none", reason: "payment_expired" }, { status: "cancelled" })),
    {
      step: "new_transaction_if_wanted",
      mayPay: false,
      mayStartNew: true,
      cardMayHaveGone: false,
      rule: "closed/payment_expired: nothing was charged",
    },
  );
});

test("documented purchase states", () => {
  const cases: [SapiomRead, string][] = [
    [ucp({ type: "payment_ready", actor: "agent" }), "pay"],
    [ucp({ type: "update_checkout", actor: "agent" }), "update_checkout"],
    [ucp({ type: "revise", actor: "agent" }), "revise_or_stop"],
    [ucp({ type: "wait", reason: "governing" }), "poll"],
    [ucp({ type: "wait", reason: "complete_in_progress" }), "poll"],
    [ucp({ type: "resend_request", actor: "agent" }), "resend_same_request"],
    [ucp({ type: "payment_submitted" }, { order: { outcome: "confirmed" } }), "order_confirmed"],
    [ucp({ type: "payment_submitted" }, { order: { outcome: "unknown" } }), "human"],
    [ucp({ type: "none" }, { status: "completed" }), "refresh_order"],
    [ucp({ type: "payment_submitted" }, { purchase: { type: "browser_checkout" }, order: null }), "check_merchant_page"],
    [ucp({ type: "blocked", reason: "payment_ended" }), "cancel_then_new"],
    [ucp({ type: "closed", reason: "merchant_refused" }), "new_transaction_if_wanted"],
    [ucp({ type: "closed", reason: "approval_denied" }), "stop"],
    [ucp({ type: "closed", reason: "payments_paused" }), "stop"],
    [ucp({ type: "closed", reason: "budget_insufficient" }), "stop"],
    [ucp({ type: "closed", reason: "payment_expired", retryable: false }), "human"],
    [ucp({ type: "payment_ready", actor: "human" }), "human"],
  ];
  for (const [read, step] of cases) {
    assert.equal(sapiomNextStep(read).step, step, JSON.stringify(read.nextAction));
  }
});

test("undocumented states fail closed to a person", () => {
  for (const read of [
    ucp({ type: "closed", reason: "something_new" }),
    ucp({ type: "brand_new_action" }),
    ucp(null),
    ucp({ type: "none" }),
    ucp({ type: "payment_submitted" }, { purchase: null }),
  ]) {
    const next = sapiomNextStep(read);
    assert.equal(next.step, "human", JSON.stringify(read));
    assert.equal(next.mayPay || next.mayStartNew, false);
  }
});

test("no state lets the agent pay twice or buy again after the card may have gone", () => {
  const types = ["payment_ready", "update_checkout", "revise", "wait", "resend_request", "payment_submitted", "none", "blocked", "closed", "x"];
  const reasons = [undefined, "governing", "paying", "complete_in_progress", "payment_expired", "approval_denied", "x"];
  const outcomes = ["confirmed", "not_confirmed", "unknown", undefined];
  for (const type of types)
    for (const reason of reasons)
      for (const actor of ["agent", "human", "none"])
        for (const retryable of [undefined, true, false])
          for (const status of ["authorized", "completed", "cancelled"])
            for (const purchase of ["ucp_checkout", "browser_checkout", undefined])
              for (const outcome of outcomes) {
                const next = sapiomNextStep({
                  status,
                  purchase: purchase ? { type: purchase } : null,
                  order: outcome ? { outcome } : null,
                  nextAction: { type, reason, actor, retryable },
                });
                if (next.mayPay) assert.equal(type, "payment_ready");
                if (next.cardMayHaveGone) assert.equal(next.mayStartNew || next.mayPay, false);
              }
});
