import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crashExperiment } from "../src/crash.ts";
import { audit } from "../src/audit.ts";

test("killed checkout workers restart from identical durable intents and reconcile against separate merchant journals", async () => {
  const root = await mkdtemp(join(tmpdir(), "receipt-gap-crash-"));
  try {
    const { dir, runs } = await crashExperiment(root);
    const [placed, absent] = runs;
    assert.deepEqual(placed.atCrash, absent.atCrash);
    assert.deepEqual(
      placed.atCrash.map((r) => r.kind),
      ["approve", "submit"],
    );
    assert.deepEqual(
      runs.map((r) => [
        r.signal,
        r.submits,
        r.lookups,
        r.verdict.orders,
        r.verdict.status,
      ]),
      [
        ["SIGKILL", 1, 1, 1, "confirmed"],
        ["SIGKILL", 1, 2, 0, "review"],
      ],
    );
    for (const r of runs) {
      const [events, orders] = await Promise.all(
        ["application", "merchant"].map(async (name) =>
          JSON.parse(
            await readFile(join(dir, r.branch, name + ".json"), "utf8"),
          ),
        ),
      );
      assert.deepEqual(audit(events, orders), [r.verdict]);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
