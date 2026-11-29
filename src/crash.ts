import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { audit } from "./audit.ts";

async function runBranch(root: string, placed: boolean) {
  const branch = placed ? "placed" : "absent";
  const dir = join(root, branch);
  await mkdir(dir);
  const appPath = join(dir, "application.sqlite");
  const merchant = new DatabaseSync(join(dir, "merchant.sqlite"));
  merchant.exec(
    "PRAGMA synchronous=FULL; CREATE TABLE orders(id INTEGER PRIMARY KEY, cart TEXT NOT NULL)",
  );
  function orders() {
    return merchant
      .prepare("SELECT id,cart FROM orders ORDER BY id")
      .all()
      .map((row) => ({
        purchaseId: "P-001",
        orderId: "M-" + row.id,
        cart: JSON.parse(String(row.cart)),
      }));
  }
  let worker: ChildProcess | undefined;
  let submits = 0,
    lookups = 0,
    interrupted = false;
  const server = createServer(async (req, res) => {
    try {
      if (
        req.url !== "/orders/P-001" ||
        (req.method !== "GET" && req.method !== "POST")
      ) {
        res.writeHead(404).end();
        return;
      }
      if (req.method === "POST") {
        submits++;
        let payload = "";
        for await (const chunk of req) payload += chunk.toString();
        if (placed || interrupted)
          merchant
            .prepare("INSERT INTO orders(cart) VALUES(?)")
            .run(JSON.stringify(JSON.parse(payload)));
        if (!interrupted) {
          // Kill only the child we spawned. The merchant deliberately withholds the response.
          interrupted = true;
          worker!.kill("SIGKILL");
          res.destroy();
          return;
        }
      } else lookups++;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(orders()[0] ?? null));
    } catch {
      res.writeHead(500).end();
    }
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const runWorker = async () => {
      worker = spawn(
        process.execPath,
        [
          fileURLToPath(
            new URL("../examples/crash-worker.ts", import.meta.url),
          ),
          appPath,
          url,
        ],
        { stdio: ["ignore", "ignore", "inherit"], timeout: 12000 },
      );
      const [code, signal] = await once(worker, "exit");
      return { code, signal };
    };
    const killed = await runWorker();
    if (!interrupted || killed.signal !== "SIGKILL")
      throw new Error("Expected a killed worker at the first submit.");
    const app = new DatabaseSync(appPath, { readOnly: true });
    try {
      function history() {
        return app
          .prepare("SELECT seq,kind,payload FROM events ORDER BY seq")
          .all()
          .map((r) => ({
            purchaseId: "P-001",
            seq: Number(r.seq),
            kind: String(r.kind),
            ...JSON.parse(String(r.payload)),
          }));
      }
      const atCrash = history();
      const recovered = await runWorker();
      if (recovered.code !== 0) throw new Error("Recovery worker failed.");
      const events = history(),
        journal = orders();
      const [verdict] = audit(events, journal);
      await Promise.all(
        [
          ["application", events],
          ["merchant", journal],
        ].map(([name, data]) =>
          writeFile(
            join(dir, name + ".json"),
            JSON.stringify(data, null, 2) + "\n",
          ),
        ),
      );
      if (
        submits !== 1 ||
        journal.length !== (placed ? 1 : 0) ||
        verdict.issues.length ||
        verdict.status !== (placed ? "confirmed" : "review")
      )
        throw new Error("Crash recovery did not reconcile. Inspect " + dir);
      return {
        branch,
        signal: killed.signal,
        atCrash,
        submits,
        lookups,
        verdict,
      };
    } finally {
      app.close();
    }
  } finally {
    worker?.kill();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    merchant.close();
  }
}

export async function crashExperiment(parent: string) {
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(join(parent, "experiment-"));
  const placed = await runBranch(dir, true);
  const absent = await runBranch(dir, false);
  if (JSON.stringify(placed.atCrash) !== JSON.stringify(absent.atCrash))
    throw new Error("Interrupted application histories differ.");
  const result = { format: "receipt-gap/crash-v1", runs: [placed, absent] };
  await writeFile(
    join(dir, "evidence.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  return { dir, ...result };
}
