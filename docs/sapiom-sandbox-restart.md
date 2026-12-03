# Repeat the browser-restart experiment

This run kills the browser after the checkout form is filled and before **Pay now**, starts a new browser process on the same port, and pays the **same** Sapiom purchase from there. A read-only recorder checks the purchase before and after the restart. It records card handoff and Sapiom's order outcome separately from what the merchant page shows.

## Result

| Run | Browser Pay | What happened |
| --- | --- | --- |
| [02](traces/sapiom-sandbox-restart-02.json), 3 Dec 2026 | 0.9.0 | Browser Pay refused the card request with `checkout_mismatch` on every page tried, including the checkout page Browser A had opened. No card was sent and no order was placed. The purchase is still `payment_ready`. |
| [01](traces/sapiom-sandbox-restart-01.json), 2 Dec 2026 | 0.7.0 | The card was sent and the merchant page confirmed the order, but Sapiom kept reading `payment_submitted`, order `not_confirmed`. |

Both runs point at the same gap. The sandbox purchase's checkout token, in UCP `checkout.id` and in `continueUrl` (`/cart/c/<token>`), never matched the `/checkouts/cn/<token>` page a browser landed on after following `continueUrl`. Three browsers produced three different checkout tokens, and none of them was the purchase's. 0.9.0 now compares those tokens and refuses. 0.7.0 did not compare them, so in run 01 the order was most likely placed on a checkout Sapiom does not read. This explanation is an inference from token comparisons and has not been confirmed with Sapiom. Reported as [sapiom/sapiom-js#1333](https://github.com/sapiom/sapiom-js/issues/1333).

## Run 02: Browser Pay 0.9.0

One purchase for the sandbox pen (`ucp_checkout`, $11.26, test Visa 4242, buyer security code on Sapiom's hosted page).

| Time (UTC) | Phase | What was observed |
| --- | --- | --- |
| 14:28:56 | before | Browser A opened `continueUrl` once, landed on a `/checkouts/cn/` page and typed the placeholder card into Shopify's real card fields. `authorized`, `payment_ready`, order `not_confirmed`. |
| 14:29:09 | closed | Browser A was killed before submit. Its debug port refused connections. |
| 14:29:20 | resume | Browser B, a new process with a new profile, opened the same `continueUrl`. Same purchase, still `payment_ready`. Shopify gave it a different checkout token from Browser A's. |
| 14:29:23 | submit | **Pay now** once. Browser Pay paused the card request and refused it with `checkout_mismatch`. Shopify's card frame retried 11 times and each retry was refused. Nothing was sent. |
| 14:33:54 | read | 20 UCP refreshes returned 200. Still `payment_ready`, order `not_confirmed`. |
| 14:40:49 | resume | Browser B2, a new process using Browser A's profile, reopened Browser A's own checkout page. Its checkout token matched Browser A's. Still `payment_ready`. |
| 14:40:52 | submit | **Pay now** once. Refused again with `checkout_mismatch`. Nothing was sent. |
| 14:46:39 | read | 30 UCP refreshes returned 200. Still `payment_ready`, order `not_confirmed`. |

Browser Pay's refusal says *"This page is not the checkout this purchase opened"*, but the B2 page was the one Browser A reached from `continueUrl`. Opening `continueUrl` again in Browser B broke Sapiom's documented rule for UCP checkout, *"open `nextAction.continueUrl` once and pay in that tab"*. Run 01 broke the same rule. Browser A's own page was refused too, so the rule does not explain the refusal on its own.

## Run 01: Browser Pay 0.7.0

[traces/sapiom-sandbox-restart-01.json](traces/sapiom-sandbox-restart-01.json) is a run with Browser Pay 0.7.0, which still had `fillCard` and no checkout check, against the Sapiom sandbox pen store (`ucp_checkout`, $11.26 with shipping and tax, test Visa 4242) on 2 Dec 2026.

| Time (UTC) | Phase | What was observed |
| --- | --- | --- |
| 20:34:48 | before | Browser A filled the checkout. The purchase read `authorized`, `payment_ready`, order `not_confirmed`. |
| 20:35:11 | closed | Browser A was killed before submit. Its debug port refused connections. |
| 20:35:28 | resume | Browser B, a different browser instance with a new profile, opened `continueUrl` again for the same purchase. Same purchase ID, merchant, revision and total. Still `payment_ready`. |
| 20:35:31 | submit | Browser B pressed **Pay now** once. Browser Pay paused the card request and relayed it. |
| 20:35:43 | merchant | The merchant page showed **Your order is confirmed** with Visa •4242 · $11.26 ([screenshot](traces/sapiom-sandbox-restart-01-merchant.png), confirmation number redacted). |
| 20:42:11 | after | The purchase read `authorized`, `payment_submitted`, order `not_confirmed`. |

Only one purchase was created and only one card handoff happened. Browser A never submitted.

**Finding.** After the merchant page confirmed the order, 17 calls to the documented `POST /v1/transactions/{id}/ucp/checkout/refresh` between 20:39 and 20:44 UTC returned 200. The order outcome stayed `not_confirmed`. `GET /v1/transactions/{id}/ucp/checkout` showed checkout status `ready_for_complete`, `order: null`, completion `handoff_only` and `payment.submitted: true`. Sapiom's rules say to report this as "payment sent, order not confirmed yet" and never pay again, so the run stops there. Run 02 suggests why: the browser paid on a checkout whose token was not the purchase's, so the UCP checkout Sapiom reads stayed open. This is an inference and has not been confirmed with Sapiom.

## Run it yourself

You need a Sapiom sandbox user key (`sk_test_` organization), a sandbox user with the test card saved, and Node.js 22.18+. [Sandbox](https://docs.sapiom.ai/sandbox) · [First purchase](https://docs.sapiom.ai/first-purchase.md)

1. Create **one** purchase for the sandbox pen (`gid://shopify/ProductVariant/46878197252181` at `https://shop.sandbox.sapiom.ai`) with a fresh idempotency key. After an uncertain create, resend the identical request with the same key. Follow `nextAction` until the purchase reads `authorized` and `payment_ready`. Without an active budget, Sapiom asks for the buyer security code on its hosted page. The sandbox code is `123`.
2. In a private shell, set `SAPIOM_SANDBOX_USER_KEY`, `SAPIOM_TRANSACTION_ID` and `SAPIOM_TEST_BROWSER_PORT` (for example `9333`). Install the browser driver:

```sh
cd examples/sapiom-browser-restart && npm install && npx playwright install chromium && cd ../..
```

3. Run the phases in order. Use a new directory under the ignored **out/** for each run. The recorder refuses to overwrite a phase.

```sh
run=out/sandbox-restart-03
(cd examples/sapiom-browser-restart && node checkout.mjs first) &   # wait for "checkout filled"
node src/sandbox-restart.ts before "$run"
kill %1                                                              # browser A dies before Pay now
node src/sandbox-restart.ts closed "$run"
(cd examples/sapiom-browser-restart && node checkout.mjs second) &  # same profile, reopens Browser A's checkout page
node src/sandbox-restart.ts resume "$run"
touch examples/sapiom-browser-restart/go                             # browser B submits once, then refreshes the UCP outcome
node src/sandbox-restart.ts after "$run" > "$run/trace.json"
```

If `kill %1` leaves Chromium running, close that window too. `closed` must report `connection-refused`.

The recorder checks that the debug port was closed between the two browsers, that the browser instance ID changed, and that Sapiom returned the same purchase ID, merchant, revision, total and currency. `before` and `resume` fail unless the purchase is still `payment_ready`. `after` fails unless the card was handed over, and it records Sapiom's order outcome as read. `checkout.mjs` never creates a purchase and submits only after `go` exists. `first` opens `continueUrl` once and saves the checkout page it lands on. `second` reuses `first`'s browser profile and reopens that page, because opening `continueUrl` again starts a new checkout. Both type into Shopify's real card fields, since Browser Pay 0.9.0 removed `fillCard`.

If Browser Pay reports `refused` with `checkout_mismatch`, nothing was sent. Do not pay again on that page. Follow [Browser Pay's guidance](https://github.com/sapiom/sapiom-js/tree/main/packages/browser-pay): cancel the purchase, and create a new one only if the cancel result's `nextAction` says to.

If the order stays `not_confirmed`, tell the user that the payment was sent and the order is not confirmed yet. If it reads `unknown`, hand it to a person. Never pay again for the same transaction. [Confirm and recover](https://docs.sapiom.ai/transactions/confirm-and-recover)

## What the trace leaves out

The trace has UTC timestamps, allowlisted states and equality checks. Purchase, merchant, browser and terms values are compared as salted HMACs kept in the private run directory. It leaves out keys, transaction IDs, card data, browser IDs, debug endpoints, action links and raw provider responses. It is an operator's observation and is not signed by Sapiom.
