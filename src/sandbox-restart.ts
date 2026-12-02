import { createHmac, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

type ReadPhase = "before" | "resume" | "after";
type Secrets = {
  salt: string;
  port: number;
  purchase: string;
  merchant: string;
  browser: string;
  terms: string;
};
type Checkpoint = {
  observedAt: string;
  phase: ReadPhase;
  state: string;
  nextAction: string;
  checkout: string;
  order: string;
};
const hash = (salt: string, value: string) =>
  createHmac("sha256", salt).update(value).digest("hex");

export function assess(raw: unknown, id: string, phase: ReadPhase) {
  const tx = raw as {
    id?: string;
    status?: string;
    purchase?: {
      type?: string;
      merchant?: { origin?: string };
      total?: { amount?: string; currency?: string };
      revision?: number;
    };
    order?: { outcome?: string } | null;
    nextAction?: { type?: string; actor?: string };
  };
  const type = tx?.purchase?.type;
  if (
    !tx ||
    tx.id !== id ||
    !(
      (type === "browser_checkout" && tx.order === null) ||
      (type === "ucp_checkout" && typeof tx.order?.outcome === "string")
    )
  )
    throw new Error(
      "Expected the original checkout with its provider order state.",
    );
  const order = type === "ucp_checkout" ? tx.order!.outcome! : "page-only";
  const purchase = tx.purchase!;
  if (tx.nextAction?.actor === "human")
    throw new Error("The next action requires a person.");
  const action = tx.nextAction?.type;
  const status = tx.status;
  if (phase === "after") {
    const handedOver =
      type === "ucp_checkout"
        ? (status === "authorized" || status === "completed") &&
          (action === "payment_submitted" || action === "none")
        : status === "completed" && action === "none";
    if (!handedOver)
      throw new Error(
        "Card relay completion has not been observed. Check the original purchase; do not resubmit.",
      );
  } else if (
    status !== "authorized" ||
    action !== "payment_ready" ||
    order === "confirmed"
  ) {
    throw new Error(
      "The original purchase is not authorized and ready. Inspect it privately before continuing.",
    );
  }
  const origin = purchase.merchant?.origin;
  if (
    !origin ||
    !origin.startsWith("https://") ||
    new URL(origin).origin !== origin
  )
    throw new Error("Expected an HTTPS merchant origin.");
  const total = purchase.total;
  if (typeof total?.amount !== "string" || typeof total.currency !== "string")
    throw new Error("Purchase total is missing.");
  return {
    origin,
    terms: JSON.stringify([
      purchase.revision ?? null,
      total.amount,
      total.currency,
    ]),
    status: status!,
    action: action!,
    type: type!,
    order,
  };
}

async function readJSON(url: URL, headers?: Record<string, string>) {
  const r = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error("Read failed with HTTP " + r.status);
  return r.json();
}

async function browserId(base: URL, merchantOrigin: string) {
  const version = await readJSON(new URL("/json/version", base));
  const tabs = await readJSON(new URL("/json/list", base));
  if (
    !Array.isArray(tabs) ||
    !tabs.some((tab) => {
      try {
        return (
          tab.type === "page" && new URL(tab.url).origin === merchantOrigin
        );
      } catch {
        return false;
      }
    })
  )
    throw new Error(
      "The test browser must have a tab open on the original merchant origin.",
    );
  const socket = new URL(version.webSocketDebuggerUrl);
  if (!/^\/devtools\/browser\/[a-zA-Z0-9-]+$/.test(socket.pathname))
    throw new Error("Missing browser instance ID.");
  return socket.pathname;
}

async function main() {
  const [phase, dir, ...extra] = process.argv.slice(2);
  if (
    !dir ||
    extra.length ||
    !["before", "closed", "resume", "after"].includes(phase)
  )
    throw new Error(
      "Usage: node src/sandbox-restart.ts before|closed|resume|after <private-run-dir>",
    );
  const port = Number(process.env.SAPIOM_TEST_BROWSER_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Set the dedicated test browser's loopback port.");
  const base = new URL("http://127.0.0.1:" + port);
  const read = async (name: string) =>
    JSON.parse(await readFile(join(dir, name + ".json"), "utf8"));
  const save = async (name: string, data: unknown) =>
    writeFile(join(dir, name + ".json"), JSON.stringify(data, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
  const stored: Secrets | undefined =
    phase === "before" ? undefined : await read("private");
  if (stored && port !== stored.port)
    throw new Error("Use the same loopback port throughout.");
  if (phase === "closed") {
    await read("before");
    try {
      await fetch(new URL("/json/version", base), {
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      });
    } catch (err) {
      if (
        (err as { cause?: { code?: string } }).cause?.code === "ECONNREFUSED"
      ) {
        await save("closed", {
          phase: "closed",
          observedAt: new Date().toISOString(),
          debugEndpoint: "connection-refused",
        });
        return;
      }
      throw new Error(
        "Could not establish that the original debug endpoint was closed.",
      );
    }
    throw new Error("The browser endpoint is still responding.");
  }
  if (phase === "resume") await read("closed");
  if (phase === "after") await read("resume");
  const key = process.env.SAPIOM_SANDBOX_USER_KEY,
    id = process.env.SAPIOM_TRANSACTION_ID;
  if (!key?.startsWith("sk_test_"))
    throw new Error("A sandbox user key is required.");
  if (!id || !/^[\w-]{1,160}$/.test(id))
    throw new Error("Set the original sandbox transaction ID.");
  const salt = stored?.salt ?? randomBytes(32).toString("hex");
  const purchase = hash(salt, id);
  if (stored && purchase !== stored.purchase)
    throw new Error("Purchase ID changed.");
  const raw = await readJSON(
    new URL("https://api.sapiom.ai/v1/transactions/" + encodeURIComponent(id)),
    { "x-api-key": key },
  );
  const observed = assess(raw, id, phase as ReadPhase);
  const merchant = hash(salt, observed.origin),
    terms = hash(salt, observed.terms);
  const browser = hash(salt, await browserId(base, observed.origin));
  if (stored && (merchant !== stored.merchant || terms !== stored.terms))
    throw new Error("Merchant, purchase revision or total changed.");
  const checkpoint: Checkpoint = {
    phase: phase as ReadPhase,
    observedAt: new Date().toISOString(),
    state: observed.status,
    nextAction: observed.action,
    checkout: observed.type,
    order: observed.order,
  };
  if (phase === "before") {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await save("private", { salt, port, purchase, merchant, browser, terms });
  } else if (phase === "resume") {
    if (browser === stored!.browser)
      throw new Error("Expected a different browser instance after restart.");
    await save("private-resumed", { browser });
  } else if (browser !== (await read("private-resumed")).browser) {
    throw new Error(
      "The post-submit observation must use the resumed browser.",
    );
  }
  await save(phase, checkpoint);
  if (phase === "resume" || phase === "after") {
    const events = await Promise.all(["before", "closed", "resume"].map(read));
    if (phase === "after") events.push(checkpoint);
    console.log(
      JSON.stringify(
        {
          format: "receipt-gap/sapiom-browser-restart-v1",
          environment: "sapiom-sandbox",
          sameProviderPurchase: true,
          browserInstanceChanged: true,
          merchantAndTermsMatched: true,
          events,
          sapiomOrderOutcome: phase === "after" ? checkpoint.order : null,
          merchantPage: "not-verified-by-recorder",
        },
        null,
        2,
      ),
    );
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch((error) => {
    // Never log raw API responses, request URLs, CDP endpoints or provider action links.
    const message = error instanceof Error ? error.message : "";
    const safe =
      /^(Usage:|Set |Use |The |Expected |Missing browser|Purchase |Merchant,|Could not establish|A sandbox|Card relay|Read failed with HTTP \d+$)/.test(
        message,
      );
    console.error(
      safe
        ? message
        : "Capture failed. Check the run directory, browser and API connectivity.",
    );
    process.exitCode = 2;
  });
