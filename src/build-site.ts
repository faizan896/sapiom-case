import { mkdir, readFile, writeFile } from "node:fs/promises";
import { renderReport } from "./report.ts";

const review = new URL("../review/", import.meta.url);
const [results, crash] = await Promise.all(
  ["results.json", "crash/evidence.json"].map(async (file) =>
    JSON.parse(await readFile(new URL(file, review), "utf8")),
  ),
);
const output = new URL("../dist/", import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL("index.html", output), await renderReport(results.suites, crash.runs));
