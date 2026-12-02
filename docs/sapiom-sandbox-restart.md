# Repeat the browser-restart experiment

This run kills the browser after the checkout form is filled and before **Pay now**, starts a new browser process on the same port, and pays the **same** Sapiom purchase from there. A read-only recorder checks the purchase before and after the restart. It records card handoff and Sapiom's order outcome separately from what the merchant page shows.

## Published run

[traces/sapiom-sandbox-restart-01.json](traces/sapiom-sandbox-restart-01.json) is a run against the Sapiom sandbox pen store (`ucp_checkout`, $11.26 with shipping and tax, test Visa 4242) on 2 Dec 2026.

| Time (UTC) | Phase | What was observed |
| --- | --- | --- |
| 20:34:48 | before | Browser A filled the checkout. The purchase read `authorized`, `payment_ready`, order `not_confirmed`. |
| 20:35:11 | closed | Browser A was killed before submit. Its debug port refused connections. |
| 20:35:28 | resume | Browser B, a different browser instance, reopened the same purchase. Same purchase ID, merchant, revision and total. Still `payment_ready`. |
| 20:35:31 | submit | Browser B pressed **Pay now** once. Browser Pay paused the card request and relayed it. |
| 20:35:43 | merchant | The merchant page showed **Your order is confirmed** with Visa •4242 · $11.26 ([screenshot](traces/sapiom-sandbox-restart-01-merchant.png), confirmation number redacted). |
| 20:42:11 | after | The purchase read `authorized`, `payment_submitted`, order `not_confirmed`. |

Only one purchase was created and only one card handoff happened. Browser A never submitted.

**Open finding.** After the merchant page confirmed the order, 17 calls to the documented `POST /v1/transactions/{id}/ucp/checkout/refresh` between 20:39 and 20:44 UTC returned 200. The order outcome stayed `not_confirmed`. `GET /v1/transactions/{id}/ucp/checkout` showed checkout status `ready_for_complete`, `order: null`, completion `handoff_only` and `payment.submitted: true`. Sapiom's rules say to report this as "payment sent, order not confirmed yet" and never pay again, so the run stops there. A likely cause is that the order completed in the browser checkout while the UCP session that Sapiom reads did not record it. This is an inference and has not been confirmed with Sapiom.

## Run it yourself

You need a Sapiom sandbox user key (`sk_test_` organization), a sandbox user with the test card saved, and Node.js 22.18+. [Sandbox](https://docs.sapiom.ai/sandbox) · [First purchase](https://docs.sapiom.ai/first-purchase.md)

1. Create **one** purchase for the sandbox pen (`gid://shopify/ProductVariant/46878197252181` at `https://shop.sandbox.sapiom.ai`) with a fresh idempotency key. After an uncertain create, resend the identical request with the same key. Follow `nextAction` until the purchase reads `authorized` and `payment_ready`. Without an active budget, Sapiom asks for the buyer security code on its hosted page. The sandbox code is `123`.
2. In a private shell, set `SAPIOM_SANDBOX_USER_KEY`, `SAPIOM_TRANSACTION_ID` and `SAPIOM_TEST_BROWSER_PORT` (for example `9333`). Install the browser driver:

```sh
cd examples/sapiom-browser-restart && npm install && npx playwright install chromium && cd ../..
```

3. Run the phases in order. Use a new directory under the ignored **out/** for each run. The recorder refuses to overwrite a phase.

```sh
run=out/sandbox-restart-01
(cd examples/sapiom-browser-restart && node checkout.mjs first) &   # wait for "checkout filled"
node src/sandbox-restart.ts before "$run"
kill %1                                                              # browser A dies before Pay now
node src/sandbox-restart.ts closed "$run"
(cd examples/sapiom-browser-restart && node checkout.mjs second) &  # wait for "checkout filled"
node src/sandbox-restart.ts resume "$run"
touch examples/sapiom-browser-restart/go                             # browser B submits once, then refreshes the UCP outcome
node src/sandbox-restart.ts after "$run" > "$run/trace.json"
```

If `kill %1` leaves Chromium running, close that window too. `closed` must report `connection-refused`.

The recorder checks that the debug port was closed between the two browsers, that the browser instance ID changed, and that Sapiom returned the same purchase ID, merchant, revision, total and currency. `before` and `resume` fail unless the purchase is still `payment_ready`. `after` fails unless the card was handed over, and it records Sapiom's order outcome as read. `checkout.mjs` never creates a purchase and submits only after `go` exists.

If the order stays `not_confirmed`, tell the user that the payment was sent and the order is not confirmed yet. If it reads `unknown`, hand it to a person. Never pay again for the same transaction. [Confirm and recover](https://docs.sapiom.ai/transactions/confirm-and-recover)

## What the trace leaves out

The trace has UTC timestamps, allowlisted states and equality checks. Purchase, merchant, browser and terms values are compared as salted HMACs kept in the private run directory. It leaves out keys, transaction IDs, card data, browser IDs, debug endpoints, action links and raw provider responses. It is an operator's observation and is not signed by Sapiom.
