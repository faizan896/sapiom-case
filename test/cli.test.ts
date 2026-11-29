import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderReport } from "../src/report.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
function run(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
}
test("demo, replay manifest, fixed adapter, and custom TypeScript adapter through the public CLI", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rg-suite-"));
  try {
    assert.equal(run("demo", "--out", dir).status, 0);
    const manifest = join(dir, "replays.json");
    const replay = run("replay", manifest);
    assert.equal(replay.status, 1);
    assert.equal(JSON.parse(replay.stdout).matchesRecordedTrace, true);
    const fixed = run("replay", manifest, "--adapter", "reference");
    assert.equal(fixed.status, 0);
    assert.equal(JSON.parse(fixed.stdout).matchesRecordedTrace, false);
    const path = join(dir, "custom.ts");
    await writeFile(
      path,
      'export function createAdapter(){return {decide:()=>"handoff"}}',
    );
    const broken = run("run", "--adapter", path, "--out", dir);
    assert.equal(broken.status, 1);
    assert.equal(run("replay", manifest).status, 2);
    assert.equal(run("replay", manifest, "--adapter", path).status, 1);
    assert.equal(run("run", "--out", dir).status, 0);
    assert.deepEqual(JSON.parse(await readFile(manifest, "utf8")), []);
    const html = await readFile(join(dir, "index.html"), "utf8");
    assert.ok(html.includes("Shared observation fingerprint"));
    assert.ok(!html.includes("@@DATA@@"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("trace data cannot inject html and invalid CLI inputs exit 2", async () => {
  const html = await renderReport([
    { name: "</script><fake>", runs: [], witness: null },
  ]);
  assert.ok(!html.includes("</script><fake>"));
  assert.equal(run("replay", "broken.case").status, 2);
  assert.equal(run("inspect", "/nonexistent-file").status, 2);
});
