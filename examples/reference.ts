import { hasMatchingReceipt, sameCart } from "../src/contract.ts";
import type { Action, Adapter, Observation } from "../src/contract.ts";

export function decide(view: Observation): Action {
  if (view.state === "ready") {
    return sameCart(view.cart, view.approved) ? "submit" : "request-approval";
  }
  if (hasMatchingReceipt(view)) return "confirm";
  if (view.lookups < 2) return "look-up";
  return "handoff";
}

export function createAdapter(): Adapter {
  return { decide };
}
