import { expect, test, type Browser, type Page } from "@playwright/test";
import { ESSENTIAL } from "./consentState";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";

// W7-1 (T-120, WCAG 2.2 AA): axe on every public page and on every dashboard page each role can reach from its
// sidebar. Zero serious or critical violations. Fake accounts exist only in the _test database
// (backend/test/e2e/fixtures.ts). A11Y_REPORT=1 records every violation without failing (the "before" count).
const API = "http://localhost:4100";
const REPORT = process.env.A11Y_REPORT === "1";
const OUT = path.join(__dirname, "..", "test-results", "a11y");

const PUBLIC = [
  "/", "/rentals", "/rentals/search", "/rentals/e2e-published-listing", "/stays", "/stays/search", "/stays/e2e-garden-stay",
  "/sale", "/pricing", "/list-property", "/about", "/terms", "/contact", "/blog", "/login", "/signup", "/forgot-password",
];
const ROLES = [
  { name: "customer", email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db", home: "/dashboard/customer" },
  { name: "lister", email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db", home: "/dashboard/lister" },
  { name: "admin", email: "e2e-admin@e2e.cribspot.test", password: "e2e-Admin-only-in-test-db", home: "/dashboard/super" },
  { name: "super-admin", email: "e2e-super@e2e.cribspot.test", password: "e2e-Super-only-in-test-db", home: "/dashboard/super" },
  { name: "editor", email: "e2e-editor@e2e.cribspot.test", password: "e2e-Editor-only-in-test-db", home: "/dashboard/editor" },
];
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

type Finding = { page: string; id: string; impact: string; nodes: number; target: string; help: string };

async function audit(page: Page, url: string): Promise<Finding[]> {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  // Leaflet tiles come from a third-party server and are decorative; the map container itself is still checked.
  const res = await new AxeBuilder({ page }).withTags(WCAG).exclude(".leaflet-tile-pane").analyze();
  return res.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({ page: url, id: v.id, impact: v.impact!, nodes: v.nodes.length, target: String(v.nodes[0]?.target ?? ""), help: v.help }));
}

function record(name: string, findings: Finding[], pages: string[]) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify({ pages, findings }, null, 2));
  console.log(`[a11y] ${name}: ${pages.length} pages, ${findings.length} serious/critical rule hits, ${findings.reduce((n, f) => n + f.nodes, 0)} nodes`);
  for (const f of findings) console.log(`[a11y]   ${f.page} ${f.impact} ${f.id} ×${f.nodes} ${f.target}`);
}

async function signedIn(browser: Browser, who: { email: string; password: string }) {
  const ctx = await browser.newContext({ storageState: ESSENTIAL });
  const res = await ctx.request.post(`${API}/api/auth/login`, { data: who });
  expect(res.ok(), `sign-in ${who.email}: ${res.status()} ${await res.text()}`).toBeTruthy();
  const body = await res.json();
  await ctx.addInitScript((s) => {
    localStorage.setItem("rk_token", s.token);
    localStorage.setItem("rk_user", JSON.stringify(s.user));
  }, body);
  return ctx.newPage();
}

test("public pages: no serious or critical axe violations", async ({ page }) => {
  test.setTimeout(900_000);
  const findings: Finding[] = [];
  for (const url of PUBLIC) findings.push(...(await audit(page, url)));
  record("public", findings, PUBLIC);
  if (!REPORT) expect(findings, JSON.stringify(findings, null, 1)).toEqual([]);
});

for (const role of ROLES) {
  test(`${role.name}: every sidebar page has no serious or critical axe violations`, async ({ browser }) => {
    test.setTimeout(1_500_000);
    const page = await signedIn(browser, role);
    await page.goto(role.home);
    const nav = page.locator("aside:visible nav");
    await expect(nav.getByRole("link").first()).toBeVisible({ timeout: 90_000 });
    const closed = page.locator("aside:visible nav button[aria-expanded='false']");
    for (let i = 0; i < 12 && (await closed.count()) > 0; i++) await closed.first().click();
    const hrefs = await nav.getByRole("link").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? ""));
    const pages = [...new Set([role.home, ...hrefs.filter((h) => h.startsWith("/dashboard") || h === "/dashboard/messages")])];
    const findings: Finding[] = [];
    for (const url of pages) findings.push(...(await audit(page, url)));
    record(role.name, findings, pages);
    if (!REPORT) expect(findings, JSON.stringify(findings, null, 1)).toEqual([]);
  });
}
