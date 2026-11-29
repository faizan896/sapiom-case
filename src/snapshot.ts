// Read-only classifier for an exported Sapiom transaction. Output is allowlisted;
// action links, card fields, purchase IDs and free-text fields never enter the result.
type Next =
  | "resume-original"
  | "seek-merchant-proof"
  | "order-confirmed"
  | "human-review";
export function assessSnapshot(raw: unknown): { next: Next; reason: string } {
  const obj = (v: unknown): Record<string, unknown> =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  const tx = obj(raw);
  const purchase = obj(tx.purchase);
  const action = obj(tx.nextAction);
  const order = obj(tx.order);
  const review = (reason: string) => ({
    next: "human-review" as const,
    reason,
  });
  if (
    typeof tx.id !== "string" ||
    !tx.id ||
    !["ucp_checkout", "browser_checkout"].includes(String(purchase.type))
  ) {
    throw new Error("Expected a purchase snapshot with id and purchase.type");
  }
  if (action.actor === "human")
    return review("The next action belongs to a person.");
  if (order.outcome === "unknown")
    return review("The order might exist. Keep the original attempt.");
  if (
    action.type === "none" &&
    tx.status === "completed" &&
    purchase.type === "ucp_checkout" &&
    order.outcome === "confirmed"
  ) {
    return {
      next: "order-confirmed",
      reason: "The UCP merchant confirmed the order.",
    };
  }
  if (
    action.type === "payment_submitted" ||
    (action.type === "none" && tx.status === "completed")
  ) {
    return {
      next: "seek-merchant-proof",
      reason:
        purchase.type === "browser_checkout"
          ? "Inspect the original merchant confirmation. Card relay alone cannot establish an order."
          : "Read the merchant outcome for this purchase. Do not submit another payment.",
    };
  }
  if (
    action.type === "payment_ready" &&
    tx.status === "authorized" &&
    purchase.type === "browser_checkout" &&
    !order.outcome
  ) {
    return {
      next: "resume-original",
      reason:
        "Re-read the current cart and approval before continuing the original purchase.",
    };
  }
  return review("This snapshot has no supported automatic recovery decision.");
}
