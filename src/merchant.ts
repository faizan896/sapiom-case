import type { Cart, Receipt } from "./contract.ts";

// Journal is held by the merchant fixture. It is never passed to the adapter.
// A repeated submit CAN place a second order. There is no implicit processor deduplication.
export class Merchant {
  readonly orders: Receipt[] = [];

  place(purchaseId: string, cart: Cart): Receipt {
    const order = {
      orderId: "order-" + (this.orders.length + 1),
      purchaseId,
      cart: structuredClone(cart),
    };
    this.orders.push(order);
    return structuredClone(order);
  }

  first(purchaseId: string): Receipt | null {
    const order = this.orders.find((row) => row.purchaseId === purchaseId);
    return order ? structuredClone(order) : null;
  }
}
