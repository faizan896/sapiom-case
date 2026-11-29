import type { Run } from "./runner.ts";
import { fingerprint } from "./runner.ts";

export type Witness = {
  prefix: string;
  placed: { id: string; step: number };
  absent: { id: string; step: number };
};

// Compare only the prefix available to the decision maker. The merchant journal is
// privileged test evidence. Including its counters in this hash would leak the answer.
export function findWitness(runs: Run[]): Witness | null {
  type Side = { id: string; step: number; count: number };
  const seen = new Map<string, Side>();
  for (const run of runs) {
    const history: unknown[] = [];
    for (const [step, entry] of run.steps.entries()) {
      history.push({ view: entry.view, restarted: entry.restarted });
      if (entry.view.state === "submitted" && entry.view.receipt === null) {
        const count = step ? run.steps[step - 1].orders : 0;
        const key = fingerprint(history);
        const side = { id: run.id, step, count };
        const other = seen.get(key);
        if (
          other &&
          Math.abs(count - other.count) === 1 &&
          Math.max(count, other.count) === 1
        ) {
          const placed = count ? side : other;
          const absent = count ? other : side;
          return {
            prefix: key,
            placed: { id: placed.id, step: placed.step },
            absent: { id: absent.id, step: absent.step },
          };
        }
        if (!other) seen.set(key, side);
      }
      history.push({ action: entry.action, event: entry.event });
    }
  }
  return null;
}
