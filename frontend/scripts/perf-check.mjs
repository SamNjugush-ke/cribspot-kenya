#!/usr/bin/env node
// frontend/scripts/perf-check.mjs — W7-2 (T-121): performance budgets on a production build (`next build && next start`).
// Lab measurement with Playwright's Chromium (no extra dependency): Moto G-class mobile emulation, 4× CPU slowdown and a
// fast-4G network profile. Per route: LCP, CLS, TBT (the lab stand-in for INP) and the JavaScript transferred (gzip).
// Budgets (public routes): LCP < 2.5 s, CLS < 0.1, TBT < 200 ms, JS ≤ 200 KB (gzip, the route's scripts up to load).
// Dashboards (one per role, with PERF_ACCOUNTS_FILE) are measured and reported against the same figures, not enforced.
// A-61 (W7c): budgets accepted as not yet met until W8 (Speed); the check REPORTS breaches and exits 0. With
// --strict it exits 1 when any public-page budget is exceeded. Usage:
//   PERF_BASE_URL=http://localhost:3000 [PERF_ACCOUNTS_FILE=../backend/.uat/accounts.local.json] npm run perf:check [-- --strict]
// PERF_ACCOUNTS_FILE (optional, local UAT accounts) adds one dashboard per role; it is never committed.
import { chromium, devices } from "@playwright/test";
import fs from "node:fs";

const BASE = (process.env.PERF_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const API = (process.env.PERF_API_URL || BASE).replace(/\/+$/, "");
const BUDGET = { lcpMs: 2500, cls: 0.1, tbtMs: 200, jsKb: 200 };
const RUNS = Number(process.env.PERF_RUNS || 2);
const STRICT = process.argv.includes("--strict");

async function firstSlug(path, pick) {
  try {
    const r = await fetch(`${API}${path}`);
    return r.ok ? pick(await r.json()) : null;
  } catch {
    return null;
  }
}

const PUBLIC = ["/", "/rentals", "/rentals/search", "/stays", "/stays/search", "/pricing"];
const rentalId = await firstSlug("/api/properties?status=PUBLISHED&limit=1", (b) => b?.items?.[0]?.id);
const staySlug = await firstSlug("/api/stays?perPage=1", (b) => b?.items?.[0]?.slug);
if (rentalId) PUBLIC.push(`/rentals/${rentalId}`);
if (staySlug) PUBLIC.push(`/stays/${staySlug}`);

const DASHBOARDS = [];
if (process.env.PERF_ACCOUNTS_FILE && fs.existsSync(process.env.PERF_ACCOUNTS_FILE)) {
  const accounts = JSON.parse(fs.readFileSync(process.env.PERF_ACCOUNTS_FILE, "utf8"));
  const list = Array.isArray(accounts) ? accounts : Object.values(accounts.accounts ?? accounts);
  const home = { RENTER: "/dashboard/customer", LISTER: "/dashboard/lister", ADMIN: "/dashboard/super", SUPER_ADMIN: "/dashboard/super", EDITOR: "/dashboard/editor", AGENT: "/dashboard/agent" };
  for (const a of list) if (a?.email && a?.password && home[a.role]) DASHBOARDS.push({ path: home[a.role], role: a.role, email: a.email, password: a.password });
}

async function login(email, password) {
  const r = await fetch(`${API}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
  return r.ok ? r.json() : null;
}

async function measure(browser, path, session) {
  const ctx = await browser.newContext({ ...devices["Moto G4"], storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: "cs_consent", value: "essential" }] }] } });
  if (session) await ctx.addInitScript((s) => { localStorage.setItem("rk_token", s.token); localStorage.setItem("rk_user", JSON.stringify(s.user)); }, session);
  await ctx.addInitScript(() => {
    window.__perf = { lcp: 0, cls: 0, tbt: 0, fcp: 0 };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.lcp = e.renderTime || e.loadTime || e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === "first-contentful-paint") window.__perf.fcp = e.startTime; }).observe({ type: "paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (window.__perf.fcp && e.startTime >= window.__perf.fcp) window.__perf.tbt += Math.max(0, e.duration - 50); }).observe({ type: "longtask", buffered: true });
  });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (1.5 * 1024 * 1024) / 8 });
  // JS for the route itself: scripts finished by the load event. Next.js prefetches linked routes when idle, after
  // load; those belong to the next page, not this one.
  const types = new Map();
  let jsBytes = 0;
  let loaded = false;
  cdp.on("Network.responseReceived", (e) => types.set(e.requestId, e.type));
  cdp.on("Network.loadingFinished", (e) => { if (!loaded && types.get(e.requestId) === "Script") jsBytes += e.encodedDataLength; });
  await page.goto(`${BASE}${path}`, { waitUntil: "load", timeout: 120_000 });
  loaded = true;
  await page.waitForTimeout(4000); // settle: data loads, late layout shifts and long tasks (no input: it would end the page)
  const p = await page.evaluate(() => window.__perf);
  await ctx.close();
  return { lcpMs: Math.round(p.lcp), cls: Number(p.cls.toFixed(3)), tbtMs: Math.round(p.tbt), jsKb: Math.round(jsBytes / 1024) };
}

const browser = await chromium.launch();
const rows = [];
const routes = [...PUBLIC.map((p) => ({ path: p, public: true })), ...DASHBOARDS.map((d) => ({ ...d, public: false }))];
for (const r of routes) {
  const session = r.public ? null : await login(r.email, r.password);
  if (!r.public && !session) { rows.push({ route: `${r.path} (${r.role})`, error: "sign-in failed" }); continue; }
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await measure(browser, r.path, session));
  const med = (k) => runs.map((x) => x[k]).sort((a, b) => a - b)[Math.floor((runs.length - 1) / 2)];
  const m = { lcpMs: med("lcpMs"), cls: med("cls"), tbtMs: med("tbtMs"), jsKb: med("jsKb") };
  const over = [m.lcpMs >= BUDGET.lcpMs && "LCP", m.cls >= BUDGET.cls && "CLS", m.tbtMs >= BUDGET.tbtMs && "TBT", m.jsKb > BUDGET.jsKb && "JS"].filter(Boolean);
  rows.push({ route: r.public ? r.path : `${r.path} (${r.role})`, ...m, over: over.join(" ") || "—", enforced: r.public });
}
await browser.close();

console.log(`perf:check — ${BASE} · Moto G4, 4× CPU, fast 4G · median of ${RUNS} · budgets LCP<${BUDGET.lcpMs} ms, CLS<${BUDGET.cls}, TBT<${BUDGET.tbtMs} ms, public JS≤${BUDGET.jsKb} KB gzip`);
console.log("| Route | LCP ms | CLS | TBT ms | JS KB (gzip) | Over budget |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(r.error ? `| ${r.route} | — | — | — | — | ${r.error} |` : `| ${r.route} | ${r.lcpMs} | ${r.cls} | ${r.tbtMs} | ${r.jsKb} | ${r.over}${r.enforced ? "" : " (report only)"} |`);
if (process.env.PERF_JSON) fs.writeFileSync(process.env.PERF_JSON, JSON.stringify(rows, null, 2));
const failed = rows.filter((r) => r.enforced && (r.error || r.over !== "—"));
if (failed.length && STRICT) {
  console.error(`perf:check FAILED (--strict) — ${failed.length} route(s) over budget`);
  process.exit(1);
}
console.log(failed.length ? `perf:check REPORT — ${failed.length} public route(s) over budget (accepted until W8; --strict fails)` : "perf:check OK");
