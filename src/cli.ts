import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Factory } from "./contract.ts";
import { findCase } from "./cases.ts";
import { runCase } from "./runner.ts";
import { runSuite, firstFailure } from "./suite.ts";
import { renderReport } from "./report.ts";
import { assessSnapshot } from "./snapshot.ts";
import { audit } from "./audit.ts";
import { createAdapter } from "../examples/reference.ts";
import {
  retry,
  amountOnly,
  staleReceipt,
  lostMemory,
} from "../examples/mutants.ts";

const builtins = new Map<string, Factory>([
  ["reference", createAdapter],
  ["repeat-submit", retry],
  ["amount-only", amountOnly],
  ["stale-receipt", staleReceipt],
  ["volatile-memory", lostMemory],
]);
const help = `Receipt Gap · checkout conformance
  node src/cli.ts demo [--out out/demo]
  node src/cli.ts crash [--out out/crash]
  node src/cli.ts run [--adapter reference|./adapter.ts] [--out out/run]
  node src/cli.ts replay <case-id|witness.json> [--adapter name|./adapter.ts]
  node src/cli.ts inspect <purchase.json>
  node src/cli.ts audit <application.json> <merchant.json>
Exit codes: 0 pass, 1 conformance failure, 2 input or runner error.`;

async function load(name: string): Promise<Factory> {
  const known = builtins.get(name);
  if (known) return known;
  if (
    !name.startsWith("./") &&
    !name.startsWith("../") &&
    !name.startsWith("/")
  ) {
    throw new Error(
      "Use a built-in adapter name or an explicit local adapter path.",
    );
  }
  const mod = await import(pathToFileURL(resolve(name)).href);
  if (typeof mod.createAdapter !== "function")
    throw new Error("Adapter must export createAdapter().");
  return mod.createAdapter;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      adapter: { type: "string" },
      out: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, arg, ...extra] = positionals;
  if (!command || values.help) {
    console.log(help);
    return;
  }
  if (command === "crash" && !arg && !values.adapter) {
    const { crashExperiment } = await import("./crash.ts");
    const experiment = await crashExperiment(
      resolve(values.out ?? "out/crash"),
    );
    console.log(JSON.stringify(experiment, null, 2));
    return;
  }
  if (
    command === "audit" &&
    arg &&
    extra.length === 1 &&
    !values.adapter &&
    !values.out
  ) {
    const [events, orders] = await Promise.all(
      [arg, extra[0]].map(async (path) =>
        JSON.parse(await readFile(path, "utf8")),
      ),
    );
    const results = audit(events, orders);
    console.log(JSON.stringify(results, null, 2));
    if (results.some((row) => row.issues.length)) process.exitCode = 1;
    return;
  }
  if (extra.length) throw new Error(help);
  if (command === "inspect" && arg && !values.adapter && !values.out) {
    console.log(
      JSON.stringify(
        assessSnapshot(JSON.parse(await readFile(arg, "utf8"))),
        null,
        2,
      ),
    );
    return;
  }
  let adapter = values.adapter ?? "reference";
  if (command === "replay" && arg && !values.out) {
    let id = arg;
    let original: string | undefined;
    if (arg.endsWith(".json")) {
      const saved = JSON.parse(await readFile(arg, "utf8"));
      const recipe = Array.isArray(saved) ? saved[0] : saved;
      if (!recipe || typeof recipe !== "object")
        throw new Error("No recorded counterexample in this file.");
      if (
        recipe.format !== "receipt-gap/replay-v1" ||
        typeof recipe.id !== "string" ||
        typeof recipe.digest !== "string" ||
        !/^[0-9a-f]{64}$/.test(recipe.digest)
      )
        throw new Error("Invalid replay file");
      id = recipe.id;
      original = recipe.digest;
      // Data files can select a known fixture; code loading always requires an explicit CLI argument.
      if (!values.adapter) {
        if (!builtins.has(recipe.builtin))
          throw new Error(
            "Pass --adapter ./your-adapter.ts to replay this custom case.",
          );
        adapter = recipe.builtin;
      }
    }
    const run = await runCase(findCase(id), await load(adapter));
    console.log(
      JSON.stringify(
        {
          ...run,
          matchesRecordedTrace: original ? original === run.digest : undefined,
        },
        null,
        2,
      ),
    );
    if (run.issues.length) process.exitCode = 1;
    return;
  }
  if (
    !["demo", "run"].includes(command) ||
    arg ||
    (command === "demo" && values.adapter)
  )
    throw new Error(help);
  const inputs =
    command === "demo"
      ? [...builtins]
      : [[adapter, await load(adapter)] as const];
  const suites = [];
  for (const [name, factory] of inputs) {
    const suite = await runSuite(
      builtins.has(name) ? name : basename(name),
      factory,
    );
    const failed = suite.runs.filter((r) => r.issues.length).length;
    console.log(
      suite.name +
        "   " +
        (suite.runs.length - failed) +
        "/" +
        suite.runs.length +
        " passed" +
        (failed ? "   " + failed + " failed" : ""),
    );
    suites.push(suite);
    if (command === "run" && failed) process.exitCode = 1;
  }
  const out = resolve(values.out ?? "out/" + command);
  await mkdir(out, { recursive: true });
  const recipes = [];
  for (const suite of suites) {
    const shortest = firstFailure(suite);
    if (shortest)
      recipes.push({
        format: "receipt-gap/replay-v1",
        id: shortest.id,
        digest: shortest.digest,
        builtin:
          builtins.has(adapter) || command === "demo" ? suite.name : null,
      });
  }
  // Write a manifest every time. A green run in the same directory cannot leave a stale failure file.
  await writeFile(
    join(out, "results.json"),
    JSON.stringify({ format: "receipt-gap/results-v1", suites }) + "\n",
  );
  await writeFile(
    join(out, "replays.json"),
    JSON.stringify(recipes, null, 2) + "\n",
  );
  const crashRuns =
    command === "demo"
      ? (await (await import("./crash.ts")).crashExperiment(join(out, "crash")))
          .runs
      : [];
  await writeFile(
    join(out, "index.html"),
    await renderReport(suites, crashRuns),
  );
  if (command === "demo") {
    if (
      suites[0].runs.some((r) => r.issues.length) ||
      suites.slice(1).some((s) => !firstFailure(s))
    )
      process.exitCode = 1;
  }
  console.log("Report: " + join(out, "index.html"));
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Input or runner error");
  process.exitCode = 2;
});
