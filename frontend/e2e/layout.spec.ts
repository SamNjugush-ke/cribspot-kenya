import { expect, test, type Browser, type Page } from "@playwright/test";
import { ESSENTIAL } from "./consentState";

// W4-B9 (U-34, U-33): at 375 px nothing scrolls sideways, and each page has exactly one <main> landmark.
// Fake accounts in the _test database only.
const API = "http://localhost:4100";
const RENTER = { email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db" };
const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };

async function mobile(browser: Browser, who?: { email: string; password: string }): Promise<Page> {
  const ctx = await browser.newContext({ storageState: ESSENTIAL, viewport: { width: 375, height: 800 } });
  if (who) {
    const res = await ctx.request.post(`${API}/api/auth/login`, { data: who });
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    await ctx.addInitScript((s) => {
      localStorage.setItem("rk_token", s.token);
      localStorage.setItem("rk_user", JSON.stringify(s.user));
    }, body);
  }
  return ctx.newPage();
}

async function overflow(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((el) => el.getBoundingClientRect().right > vw + 1 && getComputedStyle(el).position !== "fixed")
      .filter((el) => !el.closest("[data-overflow-ok], .overflow-x-auto, .overflow-auto, .overflow-hidden"))
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 4).join(".")} → ${Math.round(el.getBoundingClientRect().right)}`);
    return { scrollWidth: document.documentElement.scrollWidth, vw, wide, mains: document.querySelectorAll("main").length };
  });
}

for (const [name, path, who] of [
  ["customer dashboard", "/dashboard/customer", RENTER],
  ["customer trips", "/dashboard/trips", RENTER],
  ["lister dashboard", "/dashboard/lister", LISTER],
  ["home", "/", undefined],
  ["rentals landing", "/rentals", undefined],
  ["rentals search", "/rentals/search", undefined],
  ["stays landing", "/stays", undefined],
  ["stays search", "/stays/search", undefined],
] as const) {
  test(`${name} fits 375 px and has one <main>`, async ({ browser }) => {
    test.setTimeout(180_000);
    const page = await mobile(browser, who);
    await page.goto(path);
    await page.waitForLoadState("networkidle", { timeout: 90_000 }).catch(() => undefined);
    await page.waitForTimeout(1000);
    const o = await overflow(page);
    console.log(`[U-34] ${name}: scrollWidth ${o.scrollWidth} / ${o.vw}; mains ${o.mains}; ${o.wide.join(" | ")}`);
    expect(o.scrollWidth, o.wide.join("\n")).toBeLessThanOrEqual(o.vw);
    expect(o.mains).toBe(1);
    await page.context().close();
  });
}
