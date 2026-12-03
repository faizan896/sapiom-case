# Receipt Gap

A checkout integration test kit for the moment a merchant may have accepted an order and the agent has lost its response. Run a recovery policy against a simulated merchant, inspect the decisions it made, and replay a failing schedule from the command line.

## Try it in 60 seconds

Download **review/report.html** to open the saved interactive demo offline. The reviewed traces, replay manifests and independent merchant exports are in **review/**. Run `npm run build` to render those records with the current viewer into **dist/index.html** for static hosting.

Requires **Node.js 22.18+**. The runner, viewer and tests use only Node built-ins. From the project directory:

```sh
node src/cli.ts demo
```

Open **out/demo/index.html** directly in a browser. The report embeds its lake photograph, Inter fonts and run data and works offline. From **Overview**, the **Same timeout, two outcomes** buttons open two independently executed traces at the exact decision where the agent sees the same facts and the merchant has recorded one order or zero. The fingerprint is computed from the visible trace prefix. It excludes privileged order counts. Open **Retry after timeout** in the adapter results to see the second merchant order appear. Choose **Crash evidence** to inspect the worker restart experiment.

To reproduce that failure and check a fix against the identical schedule:

```sh
node src/cli.ts replay same.approve.lost-placed.silent.cold --adapter repeat-submit
node src/cli.ts replay same.approve.lost-placed.silent.cold --adapter reference
```

The first exits 1 with two merchant order IDs. The reference exits 0 with one journal entry and a human handoff because no receipt was available. The agent cannot see the journal in either run.

## What this tests

### Reproduce an actual worker crash

```sh
node src/cli.ts crash
```

This experiment starts an HTTP merchant on loopback and a checkout worker in another OS process. Both use their own SQLite journal. In the first run the merchant commits the order and kills the worker before returning any response. In the second it kills the worker before creating an order. The restarted worker reads the same durable approval and pending submit in both runs. It queries the original order. A matching receipt produces a confirmation. Two empty reads produce a human handoff.

Each invocation creates a fresh experiment directory under **out/crash** with an evidence summary, two independent database files per branch, and JSON exports for the audit command. The assertions count HTTP POSTs, compare the two histories at the kill point, and reconcile the final application and merchant journals. The OS kills and SQLite commits are real. The merchant, its evidence channel and all orders are local fixtures. Node 22 may print an experimental SQLite warning.

### Explore the deterministic schedules

A buyer has approved one blue notebook at USD 48.00. A fixture can change the total to USD 54.00, substitute a different SKU at the same price, or change the currency. Every amount is an integer in minor units. A scripted buyer can accept or decline a revision.

The runner enumerates **59 schedules**: four cart variants × seven delivery/evidence combinations × two memory modes, plus three declined revisions. Delivery can stop before send, succeed normally, or lose the response after the merchant placed or did not place an order. Lookup can yield a late receipt, an unrelated receipt or nothing. In cold schedules the runner creates a fresh adapter instance after the first checkout attempt. A crash before send can be followed by another reset after the successful attempt. The host process and simulated payment service remain alive.

The merchant creates a distinct order for each accepted submit. The runner compares journal effects against buyer approvals and agent-visible evidence. It flags unauthorized submissions, a second submit after a possible send, duplicate orders, and unproven confirmations. The progress checks require an adapter to finish the observable happy path and confirmed recovery cases. On silent fixtures, a handoff after a possible send is a valid outcome. Two lookups suffice for all late-receipt fixtures. This is a bounded model with one purchase at a time.

| Included adapter | Passed / 59 | What the fixture exercises |
| --- | ---: | --- |
| reference | 59 | Verify approval and receipt, read the original attempt, hand off uncertainty |
| repeat-submit | 19 | Submit again when the confirmation is missing |
| amount-only | 29 | Use numeric total alone to identify an approved cart |
| stale-receipt | 43 | Accept an unrelated merchant receipt |
| volatile-memory | 39 | Lose the previous-send flag on adapter restart |

These four deliberately faulty implementations serve as test controls. These counts describe synthetic merchant orders. Card authorizations, clearing, capture, refunds, issuer disputes and concurrent writers require separate tests. No live Sapiom or processor integration was exercised.

## Plug in your recovery logic

Export a factory from a trusted local TypeScript or ES module. Each instance receives a copied observation containing the current cart, approved cart, purchase identity, state, receipt if observed, and lookup count. It returns one of five actions. A factory lets the runner discard volatile instance state at a restart. See **src/contract.ts** for the contract and **examples/reference.ts** for a working implementation.

```ts
import type { Adapter } from './src/contract.ts';
import { decide } from './examples/reference.ts';

export function createAdapter(): Adapter {
  return {
    async decide(observation) {
      // Replace the call below with your integration's recovery decision.
      return decide(observation);
    }
  };
}
```

Save this as **my-adapter.ts** in the project root:

```sh
node src/cli.ts run --adapter ./my-adapter.ts --out out/mine
node src/cli.ts replay out/mine/replays.json --adapter ./my-adapter.ts
```

The adapter runs as local code with your process permissions. Connect the decision logic to the harness and keep external side effects in the fixture. Each suite generates a self-contained offline HTML report, machine-readable results, and a replay manifest with the shortest observed failure per adapter (by decision count, with schedule order breaking ties). The replay command accepts a case ID, a single manifest entry, or the full manifest to replay its first entry. A digest match means the normalized output reproduced byte-for-byte. A corrected adapter may produce a different digest. The case identifiers and digests are version-specific. Exit 0 is a conforming run, exit 1 is a detected failure, and exit 2 is input or runner error. Demo mode succeeds when the reference passes and every seeded control is detected.

## Audit your own completed run

Another team can compare a normalized application event export against an independent merchant journal without writing an adapter:

```sh
node src/cli.ts audit examples/application.json examples/merchant.json
```

The example has one approved submit, a missing receipt, and a human handoff. The merchant independently recorded one order. The audit reports **review**, preserving the agent's unresolved outcome. It flags a success claim without an observed matching receipt, an unauthorized cart, unmatched merchant orders and multiple distinct orders per purchase.

Export a single cutoff window that includes complete purchase histories. Normalize your stable purchase and globally scoped order IDs to opaque labels. The two files are JSON arrays:

| Application entry | Fields |
| --- | --- |
| All | purchaseId, contiguous per-purchase seq starting at 1, kind |
| approve / submit | cart with merchant, sku, quantity, currency and totalMinor |
| receipt / confirm | orderId |
| handoff | No additional fields |
| Merchant journal entry | purchaseId, orderId, cart |

A **submit** row represents a checkout that may have reached the merchant. Collapse local transport retries that were known to stop before send. **receipt** means that the application saw merchant evidence, and **confirm** means it reported success. The adapter checks a single SKU or an externally normalized basket identifier. Preserve the binding between that identifier and the full basket in your exporter. Supply only normalized fields; the output reports purchase IDs, counts and issue codes. Identical exported rows are deduplicated, conflicting rows are rejected, and array order does not determine event order. The checker assumes honest and complete source journals. A report cannot authenticate its source or resolve a missing bank-side record.

## Sapiom sandbox: browser restart

Two real Sapiom sandbox purchases were resumed in a second browser after the first was killed before **Pay now**. With Browser Pay 0.7.0 the card was sent once and the merchant page confirmed the order, but Sapiom's API kept order `not_confirmed`. With 0.9.0 Browser Pay refused the card with `checkout_mismatch`, even on the checkout page the first browser had opened, so nothing was sent. In both runs the browser's Shopify checkout token differed from the purchase's. The traces and the steps to repeat them are in [docs/sapiom-sandbox-restart.md](docs/sapiom-sandbox-restart.md).

### Next step from a transaction read

[`src/sapiom-next-step.ts`](src/sapiom-next-step.ts) maps one Sapiom transaction read to the single safe next step from [Confirm and recover](https://docs.sapiom.ai/transactions/confirm-and-recover) and Sapiom's MCP instructions. Undocumented states go to a person. A test enumerates 22,680 read combinations and checks that only `payment_ready` allows paying and that no state where the card may have gone allows a new purchase.

Run against both real sandbox purchases (GET only):

| Purchase | Read | Step |
| --- | --- | --- |
| Run 01 | `payment_submitted`, order `not_confirmed` | `refresh_order`, never pay or buy again |
| Run 02 | `closed / payment_expired` | `new_transaction_if_wanted`, nothing was charged |

```sh
SAPIOM_USER_KEY=sk_test_... node examples/sapiom-next-step/check.mjs <transactionId>
```

## Sapiom contract example

```sh
node src/cli.ts inspect examples/browser-completed.json
```

A completed browser purchase returns **seek-merchant-proof**. The same read-only interpreter can inspect a saved purchase snapshot, projecting only the documented status, checkout type, next action and order outcome into its response. Unrecognized states fall back to human review. The fixture is synthetic. The interpreter implements a conservative subset of the public API and solely advises on the next step.

The distinction between card relay and order confirmation, same-purchase recovery, human ownership of uncertain actions and revision checks is grounded in Sapiom's public documentation. This is an independent work sample. [Confirm and recover](https://docs.sapiom.ai/transactions/confirm-and-recover) · [Make a purchase](https://docs.sapiom.ai/transactions/make-a-purchase) · [Sandbox](https://docs.sapiom.ai/sandbox)

## Verify or change the kit

```sh
npm test
npm ci --ignore-scripts
npm run typecheck
```

The tests exercise the public CLI, a separately loaded adapter, reproducible replays, counterexamples, interrupted sessions, guarded snapshots and independent-journal reconciliation. **src/cases.ts** defines schedules. **src/runner.ts** runs the sequence. **src/merchant.ts** owns the hidden journal, **src/proof.ts** compares visible prefixes, and **src/audit.ts** reconciles two external exports. The report runs locally, makes no external requests, and embeds the evidence used to generate it.
