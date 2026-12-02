// Usage: node checkout.mjs first|second
//   first:  opens the purchase's continueUrl, fills shipping and the placeholder card, then waits. Kill it before submit.
//   second: a new browser process on the same port fills the same purchase, waits for ./go, submits once,
//           then reports the outcome to Sapiom with the documented UCP refresh. It never creates a purchase.
// Env: SAPIOM_SANDBOX_USER_KEY, SAPIOM_TRANSACTION_ID, SAPIOM_TEST_BROWSER_PORT. Keep them out of logs.
import { chromium } from "playwright";
import { attachInterceptor, fillCard, httpPaymentRelay } from "@sapiom/browser-pay";
import { existsSync, writeFileSync } from "node:fs";

const role = process.argv[2];
if (role !== "first" && role !== "second") throw new Error("Usage: node checkout.mjs first|second");
const key = process.env.SAPIOM_SANDBOX_USER_KEY;
const transactionId = process.env.SAPIOM_TRANSACTION_ID;
const port = Number(process.env.SAPIOM_TEST_BROWSER_PORT);
if (!key) throw new Error("Set SAPIOM_SANDBOX_USER_KEY.");
if (!transactionId || !port) throw new Error("Set SAPIOM_TRANSACTION_ID and SAPIOM_TEST_BROWSER_PORT.");
const api = "https://api.sapiom.ai";
const headers = { "x-api-key": key };
const log = (...a) => console.log(new Date().toISOString(), role, ...a);
const read = async () => {
  const r = await fetch(`${api}/v1/transactions/${transactionId}`, { headers });
  if (!r.ok) throw new Error(`Read failed with HTTP ${r.status}`);
  return r.json();
};

const tx = await read();
if (tx.purchase?.type !== "ucp_checkout" || tx.nextAction?.type !== "payment_ready")
  throw new Error(`Expected a payment_ready UCP purchase; got ${tx.nextAction?.type}. Do not pay.`);
const { placeholder } = tx.payment;
const browser = await chromium.launchPersistentContext(`./profile-${role}`, {
  headless: false,
  args: [`--remote-debugging-port=${port}`],
});
const handle = await attachInterceptor(`http://127.0.0.1:${port}`, {
  relay: httpPaymentRelay({ baseUrl: api, apiKey: key, transactionId }),
  profileId: "shopify-card-vault",
  placeholder: { number: placeholder.number, injectionRef: placeholder.injectionRef },
});
handle.on((e) => log("Browser Pay:", e.type, e.reason ?? ""));

const page = browser.pages()[0] ?? (await browser.newPage());
await page.goto(tx.nextAction.continueUrl);
const email = page.locator('input[name="email"]');
await email.waitFor({ timeout: 60000 });
if (!(await email.inputValue())) {
  const field = (n) => page.locator(`input[name="${n}"]:not([id^="autofill"])`);
  await email.fill("jane@example.com");
  await field("firstName").fill("Jane");
  await field("lastName").fill("Doe");
  await field("address1").fill("1 Market St");
  await field("city").fill("San Francisco");
  await page.locator('select[name="zone"]').selectOption("CA");
  await field("postalCode").fill("94105");
}
await page.getByText("Standard", { exact: true }).click();
const filled = await fillCard(page, placeholder);
if (!filled.ok) throw new Error("Card fields were not filled: " + filled.missing.join(","));
log("checkout filled on", new URL(page.url()).origin, "- not submitted");

if (role === "first") {
  log("kill this process now (Ctrl-C), before Pay now");
  await new Promise(() => {});
}
log("touch ./go after the recorder's resume phase passes");
while (!existsSync("./go")) await new Promise((r) => setTimeout(r, 500));
await page.getByRole("button", { name: /pay now/i }).click();
log("submitted once");
await page.waitForURL(/thank[-_]?you|orders\//i, { timeout: 120000 }).catch(() => log("no thank-you page within 120s"));
const text = await page.locator("body").innerText();
log("merchant page says order confirmed:", /your order is confirmed/i.test(text));
await page.screenshot({ path: "./merchant-page.png", fullPage: true });

for (let i = 0; i < 12; i++) {
  const r = await fetch(`${api}/v1/transactions/${transactionId}/ucp/checkout/refresh`, { method: "POST", headers });
  const now = await read();
  log("refresh", r.status, now.status, now.nextAction?.type, "order:", now.order?.outcome);
  if (now.order?.outcome === "confirmed" || now.order?.outcome === "unknown") break;
  await new Promise((r) => setTimeout(r, 5000));
}
log("done. Never pay again for this transaction. Leave this browser open and run the recorder's after phase.");
writeFileSync("./second.done", "1");
await new Promise(() => {});
