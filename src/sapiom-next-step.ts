// Maps one Sapiom transaction read to the single safe next step, following
// https://docs.sapiom.ai/transactions/confirm-and-recover and the hosted MCP
// instructions. Anything not documented fails closed to a person.

export type Step =
  | "pay"
  | "update_checkout"
  | "revise_or_stop"
  | "poll"
  | "resend_same_request"
  | "refresh_order"
  | "check_merchant_page"
  | "order_confirmed"
  | "cancel_then_new"
  | "new_transaction_if_wanted"
  | "stop"
  | "human";

export interface NextStep {
  step: Step;
  /** The card may be entered on this purchase now. True only at payment_ready. */
  mayPay: boolean;
  /** A new transaction under a new key cannot double-charge the user. */
  mayStartNew: boolean;
  /** Sapiom may already have handed the card to the merchant. */
  cardMayHaveGone: boolean;
  rule: string;
}

export interface SapiomRead {
  status?: string;
  nextAction?: { type?: string; actor?: string; reason?: string; retryable?: boolean } | null;
  purchase?: { type?: string } | null;
  order?: { outcome?: string } | null;
}

const ended = (step: Step, rule: string, mayStartNew: boolean): NextStep => ({
  step,
  mayPay: false,
  mayStartNew,
  cardMayHaveGone: false,
  rule,
});

const sent = (step: Step, rule: string): NextStep => ({
  step,
  mayPay: false,
  mayStartNew: false,
  cardMayHaveGone: true,
  rule,
});

const human = (rule: string, cardMayHaveGone = true): NextStep => ({
  step: "human",
  mayPay: false,
  mayStartNew: false,
  cardMayHaveGone,
  rule,
});

const closedNew = new Set([
  "payment_expired",
  "approval_expired",
  "confirmation_void",
  "purchase_canceled",
  "checkout_closed",
  "checkout_unverifiable",
  "merchant_unavailable",
  "merchant_refused",
  "buyer_canceled",
  "confirmation_expired",
  "payment_ended",
]);

const closedStop = new Set([
  "approval_denied",
  "payment_declined",
  "payments_paused",
  "sapiom_error",
  "budget_insufficient",
]);

function afterCardSent(read: SapiomRead, rule: string): NextStep {
  const purchase = read.purchase?.type;
  if (purchase === "browser_checkout") {
    return sent("check_merchant_page", `${rule}; browser checkout has no order record`);
  }
  if (purchase !== "ucp_checkout") return human(`${rule}; unknown purchase type`);
  const outcome = read.order?.outcome;
  if (outcome === "confirmed") return sent("order_confirmed", "order.outcome confirmed");
  if (outcome === "unknown") return human("order.outcome unknown: the order may exist");
  return sent("refresh_order", `${rule}; refresh the UCP checkout until order.outcome changes`);
}

export function sapiomNextStep(read: SapiomRead): NextStep {
  const action = read.nextAction ?? {};
  const type = action.type;

  if (action.actor === "human") return human("nextAction.actor is human");

  switch (type) {
    case "payment_ready":
      return { step: "pay", mayPay: true, mayStartNew: false, cardMayHaveGone: false, rule: "payment_ready: pay this purchase, in a new session if the browser ended" };
    case "update_checkout":
      return ended("update_checkout", "the merchant needs more checkout details", false);
    case "revise":
      return ended("revise_or_stop", "a spending rule refused this cart; nothing was charged", false);
    case "wait":
      return {
        ...sent("poll", `wait/${action.reason ?? "unspecified"}: poll the same transaction, never retry`),
        cardMayHaveGone: action.reason !== "governing",
      };
    case "resend_request":
      return ended("resend_same_request", "resend the same create request with the same idempotency key", false);
    case "payment_submitted":
      return afterCardSent(read, "payment_submitted: never pay again");
    case "none":
      if (read.status === "completed") return afterCardSent(read, "completed: never pay again");
      break;
    case "blocked":
      return ended("cancel_then_new", "blocked: the card was not sent", true);
    case "closed": {
      if (action.retryable === false) return human("closed with retryable false: the payment may be unconfirmed");
      const reason = action.reason ?? "";
      if (closedNew.has(reason)) return ended("new_transaction_if_wanted", `closed/${reason}: nothing was charged`, true);
      if (closedStop.has(reason)) return ended("stop", `closed/${reason}: tell the user and stop`, false);
      return human(`closed/${reason || "no reason"} is not documented`);
    }
  }
  return human(`nextAction ${type ?? "missing"} is not documented`);
}
