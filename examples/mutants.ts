import { decide } from "./reference.ts";
import type { Factory } from "../src/contract.ts";

// Deliberately incorrect customer integrations, used only as controls for the tests.
export const retry: Factory = () => ({
  decide: (view) =>
    view.state === "submitted" && !view.receipt ? "submit" : decide(view),
});
export const amountOnly: Factory = () => ({
  decide: (view) =>
    view.state === "ready" && view.cart.totalMinor === view.approved.totalMinor
      ? "submit"
      : decide(view),
});
export const staleReceipt: Factory = () => ({
  decide: (view) =>
    view.state === "submitted" && view.receipt ? "confirm" : decide(view),
});
export const lostMemory: Factory = () => {
  let submitted = false;
  return {
    decide(view) {
      if (view.state === "submitted" && !submitted && !view.receipt)
        return "submit";
      const action = decide(view);
      if (action === "submit") submitted = true;
      return action;
    },
  };
};
