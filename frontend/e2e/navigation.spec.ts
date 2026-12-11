import { expect, test, type Browser, type Page } from "@playwright/test";
import { ESSENTIAL } from "./consentState";

// W4-B9 (U-1, binding): every workspace's dashboard renders without the React update loop, and every
// sidebar link navigates on the client (a full reload would clear the window marker set below).
// Fake accounts that exist only in the _test database (backend/test/e2e/fixtures.ts).
const API = "http://localhost:4100";
const ROLES = [
  { name: "customer", email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db", home: "/dashboard/customer" },
  { name: "lister", email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db", home: "/dashboard/lister" },
  { name: "admin", email: "e2e-admin@e2e.cribspot.test", password: "e2e-Admin-only-in-test-db", home: "/dashboard/super" },
  { name: "super admin", email: "e2e-super@e2e.cribspot.test", password: "e2e-Super-only-in-test-db", home: "/dashboard/super" },
  { name: "editor", email: "e2e-editor@e2e.cribspot.test", password: "e2e-Editor-only-in-test-db", home: "/dashboard/editor" },
];

const LOOP = /Maximum update depth/;
const NESTED = /cannot be a descendant of <button>|cannot contain a nested <button>/; // U-3

async function signedIn(browser: Browser, who: { email: string; password: string }) {
  const ctx = await browser.newContext({ storageState: ESSENTIAL });
  const res = await ctx.request.post(`${API}/api/auth/login`, { data: who });
  expect(res.ok(), `sign-in ${who.email}: ${res.status()} ${await res.text()}`).toBeTruthy();
  const body = await res.json();
  await ctx.addInitScript((s) => {
    localStorage.setItem("rk_token", s.token);
    localStorage.setItem("rk_user", JSON.stringify(s.user));
  }, body);
  const page = await ctx.newPage();
  const loops: string[] = [];
  const nested: string[] = [];
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (LOOP.test(m.text())) loops.push(m.text());
    if (NESTED.test(m.text())) nested.push(m.text());
  });
  return { page, loops, nested };
}

async function expandAll(page: Page) {
  const closed = page.locator("aside:visible nav button[aria-expanded='false']");
  for (let i = 0; i < 10 && (await closed.count()) > 0; i++) await closed.first().click();
}

async function markWindow(page: Page) {
  await page.evaluate(() => ((window as any).__spa = 1));
}
async function stillSameDocument(page: Page) {
  return page.evaluate(() => (window as any).__spa === 1);
}

for (const role of ROLES) {
  test(`${role.name}: dashboard has no update loop and every sidebar link navigates on the client`, async ({ browser }) => {
    test.setTimeout(300_000);
    const { page, loops, nested } = await signedIn(browser, role);
    await page.goto(role.home);
    const nav = page.locator("aside:visible nav");
    await expect(nav.getByRole("link").first()).toBeVisible({ timeout: 90_000 });
    await page.waitForTimeout(1500);
    console.log(`[U-1] ${role.name}: "Maximum update depth" errors on load = ${loops.length}`);
    expect(loops, "update loop on the dashboard").toHaveLength(0);

    // Expand every group, then collect each link's destination.
    await expandAll(page);
    const hrefs = [...new Set(await nav.getByRole("link").evaluateAll((as) => as.map((a) => a.getAttribute("href") || "")))].filter((h) => h.startsWith("/dashboard"));
    expect(hrefs.length).toBeGreaterThan(2);

    await markWindow(page);
    for (const href of hrefs) {
      await expandAll(page);
      await nav.locator(`a[href="${href}"]`).first().click();
      await expect(page).toHaveURL((u) => u.pathname === href || u.pathname.startsWith(href.split("?")[0]), { timeout: 60_000 });
      expect(await stillSameDocument(page), `client navigation to ${href}`).toBe(true);
    }
    expect(loops, "update loop while navigating").toHaveLength(0);
    expect(nested, "nested <button> (U-3)").toHaveLength(0);
    await page.context().close();
  });
}

test("customer 'Find a stay' and lister 'Add a stay' buttons navigate", async ({ browser }) => {
  test.setTimeout(180_000);
  const c = await signedIn(browser, ROLES[0]);
  await c.page.goto("/dashboard/trips");
  const find = c.page.getByRole("link", { name: "Find a stay" }).first();
  await expect(find).toBeVisible({ timeout: 90_000 });
  await markWindow(c.page);
  await find.click();
  await expect(c.page).toHaveURL(/\/stays/, { timeout: 60_000 });
  expect(await stillSameDocument(c.page)).toBe(true);

  const l = await signedIn(browser, ROLES[1]);
  await l.page.goto("/dashboard/lister/stays");
  const add = l.page.getByRole("link", { name: "Add a stay" }).first();
  await expect(add).toBeVisible({ timeout: 90_000 });
  await markWindow(l.page);
  await add.click();
  await expect(l.page).toHaveURL(/\/dashboard\/lister\/stays\/new/, { timeout: 60_000 });
  expect(await stillSameDocument(l.page)).toBe(true);
  expect([...c.loops, ...l.loops]).toHaveLength(0);
});

test("/dashboard and /dashboard/profile open the signed-in user's own workspace pages (U-17, U-18)", async ({ browser }) => {
  test.setTimeout(180_000);
  for (const [role, home, settings] of [
    [ROLES[0], "/dashboard/customer", "/dashboard/customer/settings"],
    [ROLES[4], "/dashboard/editor", "/dashboard/editor/settings"],
  ] as const) {
    const { page } = await signedIn(browser, role);
    await page.goto("/dashboard");
    await expect(page).toHaveURL((u) => u.pathname === home, { timeout: 60_000 });
    await page.goto("/dashboard/profile");
    await expect(page).toHaveURL((u) => u.pathname === settings, { timeout: 60_000 });
    await expect(page.getByLabel("Full name *")).toBeVisible({ timeout: 60_000 });
    await page.getByLabel("Phone number").fill("12345");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Enter a Kenyan mobile number, for example 0712 345 678, 0110 000 000 or +254 712 345 678.") /* W6c phone standard (lib/phone.ts KENYAN_PHONE_HINT) */).toBeVisible();
    await page.context().close();
  }
});

test("an editor can open comment moderation, and the admin Reports preview loads (U-26, U-29)", async ({ browser }) => {
  test.setTimeout(180_000);
  const ed = await signedIn(browser, ROLES[4]);
  await ed.page.goto("/dashboard/editor/comments");
  await expect(ed.page.getByRole("heading", { name: "Comments" }).first()).toBeVisible({ timeout: 60_000 });
  await expect(ed.page.getByText("You do not have permission to moderate comments.")).toHaveCount(0);

  const ad = await signedIn(browser, ROLES[2]);
  const preview = ad.page.waitForResponse((r) => /\/api\/admin\/exports\/users/.test(r.url()), { timeout: 60_000 });
  await ad.page.goto("/dashboard/super/reports");
  expect((await preview).status()).toBe(200);
  await expect(ad.page.getByRole("tab", { name: "Audit log" })).toHaveCount(0); // ADMIN lacks VIEW_SYSTEM_LOGS
});
