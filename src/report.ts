import { readFile } from "node:fs/promises";
import type { Suite } from "./suite.ts";
import type { crashExperiment } from "./crash.ts";

export async function renderReport(
  suites: Suite[],
  crashRuns: Awaited<ReturnType<typeof crashExperiment>>["runs"] = [],
): Promise<string> {
  const base = new URL("../viewer/", import.meta.url);
  const [layout, styles, script] = await Promise.all(
    ["layout.html", "theme.css", "app.js"].map((path) =>
      readFile(new URL(path, base), "utf8"),
    ),
  );
  const assets = new URL("assets/", base);
  const weights = [400, 500, 600];
  const [lake, license, faces] = await Promise.all([
    readFile(new URL("lake.webp", assets), "base64"),
    readFile(new URL("Inter-LICENSE.txt", assets), "utf8"),
    Promise.all(
      weights.map(async (weight) => {
        const font = await readFile(
          new URL(`inter-latin-${weight}-normal.woff2`, assets),
          "base64",
        );
        return `@font-face{font-family:Inter;font-style:normal;font-weight:${weight};src:url("data:font/woff2;base64,${font}") format("woff2")}`;
      }),
    ),
  ]);
  // A local adapter name can contain HTML. Keep the embedded JSON inside its script element.
  const data = JSON.stringify(suites).replaceAll("<", "\\u003c");
  const values: Record<string, string> = {
    STYLE: `/* ${license} */\n${faces.join("\n")}\n:root{--lake:url("data:image/webp;base64,${lake}")}\n${styles}`,
    DATA: data,
    CRASH: JSON.stringify(crashRuns).replaceAll("<", "\\u003c"),
    SCRIPT: script,
  };
  return layout.replace(
    /@@(STYLE|DATA|CRASH|SCRIPT)@@/g,
    (_, name: string) => values[name],
  );
}
