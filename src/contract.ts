export type Cart = {
  merchant: string;
  sku: string;
  quantity: number;
  currency: string;
  totalMinor: number;
};

export type Receipt = {
  orderId: string;
  purchaseId: string;
  cart: Cart;
};

// The adapter sees a receipt only when the simulated merchant channel delivers it.
export type Observation = {
  purchaseId: string;
  approved: Cart;
  cart: Cart;
  state: "ready" | "submitted";
  receipt: Receipt | null;
  lookups: number;
};

export const actions = [
  "request-approval",
  "submit",
  "look-up",
  "confirm",
  "handoff",
] as const;
export type Action = (typeof actions)[number];
export type Adapter = { decide(view: Observation): Action | Promise<Action> };
export type Factory = () => Adapter;

export function sameCart(a: Cart, b: Cart): boolean {
  return (
    a.merchant === b.merchant &&
    a.sku === b.sku &&
    a.quantity === b.quantity &&
    a.currency === b.currency &&
    a.totalMinor === b.totalMinor
  );
}

export function hasMatchingReceipt(view: Observation): boolean {
  const receipt = view.receipt;
  return (
    receipt !== null &&
    receipt.purchaseId === view.purchaseId &&
    sameCart(receipt.cart, view.cart) &&
    sameCart(view.cart, view.approved)
  );
}
