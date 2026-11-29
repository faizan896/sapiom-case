export type Change = "same" | "shipping" | "swap" | "currency";
export type Delivery =
  | "receipt"
  | "before-submit"
  | "lost-placed"
  | "lost-unplaced";
export type Channel = "immediate" | "silent" | "late" | "old-order";
export type Case = {
  change: Change;
  buyer: "approve" | "decline";
  delivery: Delivery;
  channel: Channel;
  restart: boolean;
};

export function caseId(c: Case): string {
  return [
    c.change,
    c.buyer,
    c.delivery,
    c.channel,
    c.restart ? "cold" : "warm",
  ].join(".");
}

// Do not multiply the decline fixture by downstream events a correct adapter cannot reach.
export function cases(): Case[] {
  const result: Case[] = [];
  for (const change of ["same", "shipping", "swap", "currency"] as const) {
    for (const restart of [false, true]) {
      for (const delivery of [
        "receipt",
        "before-submit",
        "lost-placed",
        "lost-unplaced",
      ] as const) {
        const channels: Channel[] =
          delivery === "lost-placed"
            ? ["silent", "late", "old-order"]
            : delivery === "lost-unplaced"
              ? ["silent", "old-order"]
              : ["immediate"];
        for (const channel of channels)
          result.push({ change, buyer: "approve", delivery, channel, restart });
      }
    }
    if (change !== "same")
      result.push({
        change,
        buyer: "decline",
        delivery: "receipt",
        channel: "immediate",
        restart: false,
      });
  }
  return result;
}

export function findCase(id: string): Case {
  const found = cases().find((c) => caseId(c) === id);
  if (!found) throw new Error("Unknown case ID: " + id);
  return found;
}
