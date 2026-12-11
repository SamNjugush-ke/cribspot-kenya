import { expect, test, type Browser, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ESSENTIAL } from "./consentState";

// W7e (A-65): the redesigned dashboards. For every role: each menu item, clicked in the sidebar (client-side
// navigation, the U-1 guard), reaches a page with one h1 and no error; the permission-limited admin sees only
// permitted items and cannot open a forbidden route from the URL bar; axe on each overview; at 390 px the bottom
// tabs and the More sheet work. Fake accounts exist only in the _test database (backend/test/e2e/fixtures.ts).
const API = "http://localhost:4100";
const ROLES = [
  { name: "customer", email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db", home: "/dashboard/customer" },
  { name: "lister", email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db", home: "/dashboard/lister" },
  { name: "super admin", email: "e2e-super@e2e.cribspot.test", password: "e2e-Super-only-in-test-db", home: "/dashboard/super" },
  { name: "limited admin", email: "e2e-admin@e2e.cribspot.test", password: "e2e-Admin-only-in-test-db", home: "/dashboard/super" },
  { name: "editor", email: "e2e-editor@e2e.cribspot.test", password: "e2e-Editor-only-in-test-db", home: "/dashboard/editor" },
  { name: "agent", email: "e2e-agent@e2e.cribspot.test", password: "e2e-Agent-only-in-test-db", home: "/dashboard/agent" },
];
const BROKEN = /This page could not be found|Something went wrong|Application error|Unhandled Runtime Error/;

async function signedIn(browser: Browser, who: { email: string; password: string }, viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ storageState: ESSENTIAL, viewport });
  const res = await ctx.request.post(`${API}/api/auth/login`, { data: who });
  expect(res.ok(), `sign-in ${who.email}: ${res.status()}`).toBeTruthy();
  const body = await res.json();
  await ctx.addInitScript((s) => {
    localStorage.setItem("rk_token", s.token);
    localStorage.setItem("rk_user", JSON.stringify(s.user));
  }, body);
  return ctx.newPage();
}
const sidebar = (page: Page) => page.locator("aside").getByRole("navigation", { name: "Dashboard" });

test.describe("dashboards", () => {
  for (const role of ROLES) {
    test(`${role.name}: every menu item reaches a page with one h1 and no error`, async ({ browser }) => {
      test.setTimeout(1_200_000);
      const page = await signedIn(browser, role);
      await page.goto(role.home);
      const nav = sidebar(page);
      await expect(nav.getByRole("link").first()).toBeVisible({ timeout: 120_000 });
      await page.waitForTimeout(1500); // the console menu fills in once the permissions are read
      const items = await nav.getByRole("link").evaluateAll((as) => as.map((a) => ({ href: a.getAttribute("href") || "", label: (a.textContent || "").trim() })));
      expect(items.length, "menu items").toBeGreaterThan(2);
      for (const it of items) {
        await sidebar(page).locator(`a[href="${it.href}"]`).first().click();
        await expect(page, it.label).toHaveURL((u) => u.pathname === it.href, { timeout: 120_000 });
        await expect(page.locator("main h1").first(), `${it.label}: h1`).toBeVisible({ timeout: 120_000 });
        expect(await page.locator("main h1").count(), `${it.label}: one h1`).toBe(1);
        await expect(page.getByText(BROKEN)).toHaveCount(0);
        await expect(sidebar(page).locator(`a[href="${it.href}"]`).first()).toHaveAttribute("aria-current", "page");
      }
      await page.context().close();
    });
  }

  test("limited admin: only permitted items, and a forbidden route stays closed from the URL bar", async ({ browser }) => {
    test.setTimeout(300_000);
    const page = await signedIn(browser, ROLES[3]);
    await page.goto("/dashboard/super");
    const nav = sidebar(page);
    await expect(nav.getByRole("link").first()).toBeVisible({ timeout: 120_000 });
    await page.waitForTimeout(1500);
    await expect(nav.getByRole("link", { name: "Access control" })).toHaveCount(0);
    await page.goto("/dashboard/super/access");
    await page.waitForTimeout(3000);
    await expect(page.getByRole("heading", { name: /Access control/i })).toHaveCount(0);
    await page.context().close();
  });

  test("overviews: no serious or critical axe violations", async ({ browser }) => {
    test.setTimeout(600_000);
    for (const role of ROLES) {
      const page = await signedIn(browser, role);
      await page.goto(role.home);
      await expect(page.locator("main h1").first()).toBeVisible({ timeout: 120_000 });
      await page.waitForTimeout(2000);
      const axe = await new AxeBuilder({ page }).analyze();
      const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`), `axe on ${role.name} overview`).toEqual([]);
      await page.context().close();
    }
  });

  test("390 px: the bottom tabs and the More sheet work", async ({ browser }) => {
    test.setTimeout(300_000);
    const page = await signedIn(browser, ROLES[0], { width: 390, height: 844 });
    await page.goto("/dashboard/customer");
    const tabs = page.getByRole("navigation", { name: "Dashboard" });
    await expect(tabs.getByRole("link", { name: "Trips" })).toBeVisible({ timeout: 120_000 });
    expect(await page.locator("aside").isVisible()).toBe(false);
    await tabs.getByRole("link", { name: "Trips" }).click();
    await expect(page).toHaveURL(/\/dashboard\/trips$/, { timeout: 120_000 });
    await expect(tabs.getByRole("link", { name: "Trips" })).toHaveAttribute("aria-current", "page");
    await tabs.getByRole("button", { name: /^More/ }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("link", { name: "Alerts" }).click();
    await expect(page).toHaveURL(/\/dashboard\/customer\/alerts$/, { timeout: 120_000 });
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    expect(m.sw).toBeLessThanOrEqual(m.iw);
    await page.context().close();
  });
});
