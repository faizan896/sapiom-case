import { cases } from "./cases.ts";
import type { Factory } from "./contract.ts";
import { runCase } from "./runner.ts";
import type { Run } from "./runner.ts";
import { findWitness } from "./proof.ts";
import type { Witness } from "./proof.ts";

export type Suite = { name: string; runs: Run[]; witness: Witness | null };
export async function runSuite(name: string, factory: Factory): Promise<Suite> {
  const runs = [];
  for (const scenario of cases()) runs.push(await runCase(scenario, factory));
  return { name, runs, witness: findWitness(runs) };
}

export function firstFailure(suite: Suite): Run | undefined {
  return suite.runs
    .filter((r) => r.issues.length)
    .sort((a, b) => a.steps.length - b.steps.length)[0];
}
