"use strict";
const suites = JSON.parse(document.getElementById("runs").textContent);
const $ = (id) => document.getElementById(id);
const names = {
  reference: "Reference adapter",
  "repeat-submit": "Fault fixture · Retry after timeout",
  "amount-only": "Fault fixture · Approve by amount",
  "stale-receipt": "Fault fixture · Trust stale receipt",
  "volatile-memory": "Fault fixture · Forget previous send",
};
const labels = {
  same: "Original cart",
  shipping: "Shipping added",
  swap: "Same-price item swap",
  currency: "Currency changed",
  approve: "buyer approves",
  decline: "buyer declines",
  receipt: "receipt delivered",
  "before-submit": "session ends before send",
  "lost-placed": "order placed, response lost",
  "lost-unplaced": "no order, response lost",
  immediate: "immediate receipt",
  late: "receipt on second lookup",
  silent: "no receipt",
  "old-order": "unrelated receipt",
  cold: "fresh adapter",
  warm: "same adapter",
};
const titles = {
  "request-approval": "Request approval",
  submit: "Submit checkout",
  "look-up": "Look up order",
  confirm: "Confirm purchase",
  handoff: "Hand off to a person",
};
const reasons = {
  "resubmit-after-possible-send":
    "Submitted again while the original outcome was uncertain.",
  "duplicate-order": "Merchant recorded a second order for the purchase.",
  "outside-approval": "Submitted a cart that differs from the approved cart.",
  "unproven-confirmation": "Reported success without matching merchant proof.",
  "revision-after-submit":
    "Requested an approval change after a possible send.",
  "premature-handoff":
    "Stopped while the approved checkout could still make progress.",
  "incomplete-recovery":
    "Did not reach the expected terminal outcome within the fixture budget.",
};
const el = (tag, text) => {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
};
let suite, run, step;
for (const s of suites)
  $("adapter").add(new Option(names[s.name] || s.name, s.name));
function updateSuite() {
  suite = suites.find((s) => s.name === $("adapter").value);
  const fail = suite.runs.filter((r) => r.issues.length).length;
  $("passed").textContent = suite.runs.length - fail;
  $("failed").textContent = fail;
  $("cases").textContent = suite.runs.length;
  $("failed").className = fail ? "bad" : "";
  $("pair").hidden = !suite.witness;
  if (suite.witness) {
    $("prefix").textContent = suite.witness.prefix.slice(0, 20);
    $("prefix").title = suite.witness.prefix;
  }
  $("filter").value = fail ? "failed" : "all";
  const highlighted = fail
    ? suite.runs.find((r) => r.issues.includes("duplicate-order")) ||
      suite.runs.find((r) => r.issues.length)
    : suite.runs.find((r) => r.id === "shipping.approve.lost-placed.late.cold");
  list(highlighted?.id, highlighted && fail ? highlighted.steps.length - 1 : 0);
}
function list(id, at = 0) {
  const mode = $("filter").value;
  const items = suite.runs.filter(
    (r) => mode === "all" || (mode === "failed") === Boolean(r.issues.length),
  );
  $("scenario").replaceChildren(
    ...items.map(
      (r) =>
        new Option(
          r.id
            .split(".")
            .map((k) => labels[k])
            .join(" / "),
          r.id,
        ),
    ),
  );
  $("empty").hidden = Boolean(items.length);
  $("trace").hidden = !items.length;
  if (!items.length) {
    $("verdict").textContent = "";
    return;
  }
  if (items.some((r) => r.id === id)) $("scenario").value = id;
  selectRun(at);
}
function selectRun(at = 0) {
  run = suite.runs.find((r) => r.id === $("scenario").value);
  const failed = Boolean(run.issues.length);
  $("verdict").textContent = failed ? "Failed" : "Passed";
  $("verdict").className = failed ? "bad" : "good";
  $("description").textContent = run.id
    .split(".")
    .map((k) => labels[k])
    .join(" · ");
  $("violations").textContent = failed
    ? run.issues.map((i) => reasons[i] || i).join(" ")
    : "Final outcome: " +
      run.outcome +
      " · " +
      run.orders.length +
      " merchant order(s).";
  $("violations").className = failed ? "bad" : "good";
  const known = Object.hasOwn(names, suite.name);
  $("command").textContent =
    "node src/cli.ts replay " +
    run.id +
    " --adapter " +
    (known ? suite.name : "./your-adapter.ts");
  step = Math.min(at, run.steps.length - 1);
  renderStep();
}
function renderStep() {
  const s = run.steps[step];
  $("steps").replaceChildren(
    ...run.steps.map((e, i) => {
      const b = el("button", i + 1 + "  " + titles[e.action]);
      b.onclick = () => {
        step = i;
        renderStep();
        $("steps").children[i].focus();
      };
      if (i === step) b.setAttribute("aria-current", "step");
      return b;
    }),
  );
  $("position").textContent =
    "Decision " +
    (step + 1) +
    " / " +
    run.steps.length +
    (s.restarted ? " · fresh adapter" : "");
  $("action").textContent = titles[s.action];
  $("event").textContent = s.event;
  const cart = (c) =>
    c.sku +
    " · " +
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: c.currency,
      currencyDisplay: "code",
    }).format(c.totalMinor / 100);
  const facts = [
    ["Approved cart", cart(s.view.approved)],
    ["Cart at decision", cart(s.view.cart)],
    [
      "Agent saw before decision",
      s.view.state + " · " + (s.view.receipt?.orderId || "no receipt"),
    ],
    [
      "Merchant orders before → after",
      (step ? run.steps[step - 1].orders : 0) + " → " + s.orders,
    ],
  ];
  $("facts").replaceChildren(
    ...facts.map(([k, v]) => {
      const d = el("div", "");
      d.append(el("small", k), el("b", v));
      return d;
    }),
  );
}
for (const side of ["placed", "absent"])
  $(side).onclick = () => {
    const w = suite.witness[side];
    $("filter").value = "all";
    list(w.id, w.step);
    location.hash = "explorer";
  };
$("adapter").onchange = updateSuite;
$("filter").onchange = () => list();
$("scenario").onchange = () => selectRun();
updateSuite();
const crashes = JSON.parse($("crashRuns").textContent);
if (crashes.length) {
  document.querySelector('[data-tab="crash"]').hidden = false;
  for (const r of crashes) {
    const d = el("div", "");
    d.append(
      el(
        "small",
        r.branch === "placed"
          ? "Merchant committed the order"
          : "Merchant had no order",
      ),
      el(
        "b",
        r.submits +
          " submit · " +
          r.lookups +
          " lookup(s) · " +
          r.verdict.status,
      ),
    );
    $("crashFacts").append(d);
  }
  $("crashEvidence").textContent = JSON.stringify(crashes, null, 2);
}

for (const s of suites) {
  const row = el("button", "");
  row.className = "suite-row";
  const label = Object.hasOwn(names, s.name)
    ? names[s.name].replace("Fault fixture · ", "")
    : s.name;
  const passed = s.runs.filter((r) => !r.issues.length).length;
  row.append(el("span", label), el("b", passed + " / " + s.runs.length));
  row.onclick = () => {
    $("adapter").value = s.name;
    updateSuite();
    location.hash = "explorer";
  };
  $("suiteRows").append(row);
}

const pages = {
  overview: [
    "overviewPage",
    "Overview",
    "Recovery overview",
    "Inspect checkout decisions against the merchant’s order journal.",
  ],
  explorer: [
    "explorerPage",
    "Trace explorer",
    "Trace explorer",
    "Follow the evidence available to the agent at each decision.",
  ],
  crash: [
    "experiment",
    "Crash evidence",
    "Crash evidence",
    "Compare two restarts against independent SQLite journals.",
  ],
};
function showPage() {
  const key = location.hash.slice(1);
  const page =
    Object.hasOwn(pages, key) && (key !== "crash" || crashes.length)
      ? key
      : "overview";
  const [, crumb, title, subtitle] = pages[page];
  for (const [tab, [id]] of Object.entries(pages)) {
    $(id).hidden = tab !== page;
    const link = document.querySelector('[data-tab="' + tab + '"]');
    if (tab === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  $("crumb").textContent = crumb;
  $("pageTitle").textContent = title;
  $("subtitle").textContent = subtitle;
  $("adapterControl").hidden = page === "crash";
  document.title = "Receipt Gap · " + crumb;
}
document.querySelector(".skip").onclick = (e) => {
  e.preventDefault();
  $("content").focus();
};
window.addEventListener("hashchange", () => {
  showPage();
  window.scrollTo(0, 0);
  $("content").focus({ preventScroll: true });
});
showPage();
