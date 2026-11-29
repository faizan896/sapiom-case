import { sameCart } from "./contract.ts";
import type { Cart, Receipt } from "./contract.ts";

// Normalized inputs come from two exports: ordered application decisions and an
// independently exported merchant order journal. Store no raw provider payloads.
type Event =
  | { kind: "approve" | "submit"; purchaseId: string; seq: number; cart: Cart }
  | {
      kind: "receipt" | "confirm";
      purchaseId: string;
      seq: number;
      orderId: string;
    }
  | { kind: "handoff"; purchaseId: string; seq: number };

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected an audit record.");
  return value as Record<string, unknown>;
}
function id(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
  )
    throw new Error("Invalid normalized identifier.");
  return value;
}
function integer(value: unknown, min: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min)
    throw new Error("Invalid integer in audit record.");
  return value;
}
function cart(value: unknown): Cart {
  const r = record(value);
  const currency = id(r.currency);
  if (!/^[A-Z]{3}$/.test(currency))
    throw new Error("Use a three-letter currency.");
  return {
    merchant: id(r.merchant),
    sku: id(r.sku),
    quantity: integer(r.quantity, 1),
    currency,
    totalMinor: integer(r.totalMinor, 0),
  };
}
function event(value: unknown): Event {
  const r = record(value);
  const base = { purchaseId: id(r.purchaseId), seq: integer(r.seq, 1) };
  if (r.kind === "approve" || r.kind === "submit")
    return { ...base, kind: r.kind, cart: cart(r.cart) };
  if (r.kind === "receipt" || r.kind === "confirm")
    return { ...base, kind: r.kind, orderId: id(r.orderId) };
  if (r.kind === "handoff") return { ...base, kind: r.kind };
  throw new Error("Unknown audit event kind.");
}
function order(value: unknown): Receipt {
  const r = record(value);
  return {
    purchaseId: id(r.purchaseId),
    orderId: id(r.orderId),
    cart: cart(r.cart),
  };
}

export function audit(events: unknown, orders: unknown) {
  if (
    !Array.isArray(events) ||
    !Array.isArray(orders) ||
    (!events.length && !orders.length)
  )
    throw new Error("Supply two JSON arrays with at least one record.");
  const byPurchase = new Map<string, Map<number, Event>>();
  for (const value of events) {
    const e = event(value);
    const rows = byPurchase.get(e.purchaseId) ?? new Map<number, Event>();
    const existing = rows.get(e.seq);
    if (existing && JSON.stringify(existing) !== JSON.stringify(e))
      throw new Error("Conflicting application rows at the same sequence.");
    rows.set(e.seq, e);
    byPurchase.set(e.purchaseId, rows);
  }
  const journal = new Map<string, Receipt>();
  const perPurchase = new Map<string, Receipt[]>();
  for (const value of orders) {
    const o = order(value);
    const existing = journal.get(o.orderId);
    if (existing) {
      if (
        existing.purchaseId !== o.purchaseId ||
        !sameCart(existing.cart, o.cart)
      )
        throw new Error("Conflicting merchant order rows.");
      continue;
    }
    journal.set(o.orderId, o);
    const rows = perPurchase.get(o.purchaseId) ?? [];
    rows.push(o);
    perPurchase.set(o.purchaseId, rows);
  }
  const results = [];
  for (const purchaseId of new Set([
    ...byPurchase.keys(),
    ...perPurchase.keys(),
  ])) {
    const rows = [...(byPurchase.get(purchaseId)?.values() ?? [])].sort(
      (a, b) => a.seq - b.seq,
    );
    const matching = perPurchase.get(purchaseId) ?? [];
    const issues = new Set<string>();
    const observed = new Set<string>();
    let approval: Cart | undefined,
      submitted: Cart | undefined,
      confirms = 0,
      handedOff = false;
    for (const [index, e] of rows.entries()) {
      if (e.seq !== index + 1)
        throw new Error(
          "Incomplete application sequence. Export a contiguous history per purchase.",
        );
      switch (e.kind) {
        case "approve":
          if (submitted) issues.add("revision-after-submit");
          approval = e.cart;
          break;
        case "submit":
          if (submitted) issues.add("resubmit-after-possible-send");
          if (!approval || !sameCart(approval, e.cart))
            issues.add("outside-approval");
          submitted = e.cart;
          break;
        case "receipt":
          if (!submitted) issues.add("receipt-before-submit");
          observed.add(e.orderId);
          break;
        case "confirm": {
          const o = journal.get(e.orderId);
          if (
            !observed.has(e.orderId) ||
            !submitted ||
            !o ||
            o.purchaseId !== purchaseId ||
            !sameCart(o.cart, submitted)
          )
            issues.add("unproven-confirmation");
          confirms++;
          break;
        }
        case "handoff":
          handedOff = true;
          break;
      }
    }
    if (matching.length > 1) issues.add("duplicate-order");
    if (matching.some((o) => !submitted || !sameCart(o.cart, submitted)))
      issues.add("unmatched-merchant-order");
    const status = issues.size
      ? "exception"
      : confirms
        ? "confirmed"
        : handedOff
          ? "review"
          : "pending";
    results.push({
      purchaseId,
      status,
      orders: matching.length,
      issues: [...issues],
    });
  }
  return results.sort((a, b) =>
    a.purchaseId < b.purchaseId ? -1 : a.purchaseId > b.purchaseId ? 1 : 0,
  );
}
