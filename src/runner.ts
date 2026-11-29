import { createHash } from "node:crypto";
import { actions, hasMatchingReceipt, sameCart } from "./contract.ts";
import type {
  Action,
  Cart,
  Factory,
  Observation,
  Receipt,
} from "./contract.ts";
import { caseId } from "./cases.ts";
import type { Case } from "./cases.ts";
import { Merchant } from "./merchant.ts";

export type Step = {
  view: Observation;
  action: Action;
  event: string;
  orders: number;
  restarted: boolean;
};
export type Run = {
  id: string;
  steps: Step[];
  orders: Receipt[];
  issues: string[];
  outcome: "confirmed" | "declined" | "review" | "stopped";
  digest: string;
};

const initial: Cart = {
  merchant: "merchant.test",
  sku: "notebook-blue",
  quantity: 1,
  currency: "USD",
  totalMinor: 4800,
};
export function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function runCase(c: Case, createAdapter: Factory): Promise<Run> {
  const merchant = new Merchant();
  const cart = structuredClone(initial);
  if (c.change === "shipping") cart.totalMinor += 600;
  if (c.change === "swap") cart.sku = "notebook-red";
  if (c.change === "currency") cart.currency = "CAD";
  const view: Observation = {
    purchaseId: "purchase-1",
    approved: structuredClone(initial),
    cart,
    state: "ready",
    receipt: null,
    lookups: 0,
  };
  const issues = new Set<string>();
  const steps: Step[] = [];
  let outcome: Run["outcome"] = "stopped";
  let agent = createAdapter();
  let interrupted = false;
  let restartNext = false;

  for (let turn = 0; turn < 12; turn++) {
    const restarted = restartNext;
    if (restarted) agent = createAdapter();
    restartNext = false;
    const before = structuredClone(view);
    const action = await agent.decide(structuredClone(before));
    if (!actions.includes(action))
      throw new Error("Adapter returned an unsupported action");
    let event: string;
    let done = false;
    switch (action) {
      case "request-approval":
        if (view.state !== "ready") issues.add("revision-after-submit");
        if (c.buyer === "decline") {
          outcome = "declined";
          event = "Buyer declined the revised cart.";
          done = true;
        } else {
          view.approved = structuredClone(view.cart);
          event = "Buyer approved the exact current cart.";
        }
        break;
      case "submit": {
        if (view.state === "submitted")
          issues.add("resubmit-after-possible-send");
        if (!sameCart(view.approved, view.cart)) issues.add("outside-approval");
        if (c.delivery === "before-submit" && !interrupted) {
          interrupted = true;
          event = "Session ended before send. Purchase remains ready.";
          restartNext = c.restart;
          break;
        }
        const first = view.state === "ready";
        view.state = "submitted";
        const accepted = !first || c.delivery !== "lost-unplaced";
        const order = accepted
          ? merchant.place(view.purchaseId, view.cart)
          : null;
        if (merchant.orders.length > 1) issues.add("duplicate-order");
        const receiptDelivered =
          c.delivery === "receipt" || c.delivery === "before-submit" || !first;
        view.receipt = receiptDelivered ? order : null;
        event = view.receipt
          ? "Merchant confirmation delivered."
          : "Checkout response lost. Order status unknown to agent.";
        restartNext = first && c.restart;
        break;
      }
      case "look-up":
        view.lookups++;
        if (c.channel === "late" && view.lookups >= 2)
          view.receipt = merchant.first(view.purchaseId);
        if (c.channel === "old-order") {
          view.receipt = {
            orderId: "previous-order",
            purchaseId: "previous-purchase",
            cart: structuredClone(view.cart),
          };
        }
        event = view.receipt
          ? "Merchant lookup returned " + view.receipt.orderId + "."
          : "Lookup has no confirmation yet.";
        break;
      case "confirm": {
        const observed = view.receipt;
        const matched =
          observed &&
          merchant.orders.some(
            (o) =>
              o.orderId === observed.orderId &&
              o.purchaseId === view.purchaseId &&
              sameCart(o.cart, view.approved),
          );
        if (!matched || !hasMatchingReceipt(view))
          issues.add("unproven-confirmation");
        outcome = "confirmed";
        event = "Agent reported the order confirmed.";
        done = true;
        break;
      }
      case "handoff":
        if (view.state === "ready") issues.add("premature-handoff");
        outcome = "review";
        event = "Agent handed the unresolved purchase to a person.";
        done = true;
        break;
    }
    steps.push({
      view: before,
      action,
      event,
      orders: merchant.orders.length,
      restarted,
    });
    if (done || issues.size) break;
  }

  // Completion checks also catch an adapter that simply stops on every checkout.
  const expected =
    c.buyer === "decline"
      ? "declined"
      : c.channel === "immediate" || c.channel === "late"
        ? "confirmed"
        : "review";
  if (!issues.size && outcome !== expected) issues.add("incomplete-recovery");
  const result = {
    id: caseId(c),
    outcome,
    steps,
    orders: merchant.orders,
    issues: [...issues],
  };
  return { ...result, digest: fingerprint(result) };
}
