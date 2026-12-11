import path from "path";
import { expect, test, type Page, type Response } from "@playwright/test";
import { ESSENTIAL } from "./consentState";

// W4-B9 (U-2, binding): a lister manages a rental end to end through the redesigned workspace, and every
// call goes to the documented /api/properties endpoints. Fake lister in the _test database only.
const API = "http://localhost:4100";
const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };
const TITLE = `E2E Managed Rental ${Date.now().toString(36)}`;

function waitApi(page: Page, method: string, re: RegExp) {
  return page.waitForResponse((r: Response) => r.request().method() === method && re.test(new URL(r.url()).pathname), { timeout: 60_000 });
}

async function remainingListings(page: Page, token: string) {
  const r = await page.request.get(`${API}/api/me/allowances`, { headers: { Authorization: `Bearer ${token}` } });
  expect(r.ok()).toBeTruthy();
  const j = await r.json();
  return Number(j.totals.listings.remaining);
}

test("a lister creates, publishes, unpublishes, features, edits and deletes a rental", async ({ browser }) => {
  test.setTimeout(300_000);
  const ctx = await browser.newContext({ storageState: ESSENTIAL });
  const login = await ctx.request.post(`${API}/api/auth/login`, { data: LISTER });
  expect(login.ok()).toBeTruthy();
  const session = await login.json();
  await ctx.addInitScript((s) => {
    localStorage.setItem("rk_token", s.token);
    localStorage.setItem("rk_user", JSON.stringify(s.user));
  }, session);
  const page = await ctx.newPage();
  const before = await remainingListings(page, session.token);

  // Step 1 — basic details → draft created.
  await page.goto("/dashboard/lister/list");
  await page.getByLabel("Title *").fill(TITLE);
  await page.getByLabel("Neighbourhood, estate or village *").fill("Kilimani");
  await page.getByLabel("County *").selectOption("Nairobi");
  await page.getByLabel("Constituency *").selectOption({ index: 1 });
  await page.getByLabel("Ward *").selectOption({ index: 1 });
  await page.getByLabel("Description *").fill("A bright studio close to shops, with water and parking, used by the end-to-end tests.");
  const created = waitApi(page, "POST", /^\/api\/properties$/);
  await page.getByRole("button", { name: /Next: Unit Details/ }).click();
  expect((await created).status()).toBe(201);

  // Step 2 — the A-46 rule is shown for a Studio with 3 bedrooms, then fixed; the draft is saved (PATCH /api/properties/:id).
  await page.getByLabel("Type *").selectOption("Studio");
  await page.getByLabel("Bedrooms *").fill("3");
  await page.getByLabel("Bathrooms *").fill("1");
  await page.getByLabel("Monthly rent (KES) *").fill("25000");
  await expect(page.locator("#unit-bedrooms-error")).toBeVisible();
  await page.getByLabel("Bedrooms *").fill("1");
  await expect(page.locator("#unit-bedrooms-error")).toHaveCount(0);
  const saved = waitApi(page, "PATCH", /^\/api\/properties\/[^/]+$/);
  await page.getByRole("button", { name: /Next: Images/ }).click();
  expect((await saved).status()).toBe(200);

  // Step 3 — a photo uploads, then publish (one listing allowance used).
  const uploaded = waitApi(page, "POST", /^\/api\/properties\/[^/]+\/images$/);
  await page.locator('input[type="file"]').setInputFiles(path.join(__dirname, "..", "public", "hero.png"));
  expect((await uploaded).status()).toBe(201);
  await page.getByRole("button", { name: "Submit" }).click();
  const published = waitApi(page, "PATCH", /^\/api\/properties\/[^/]+\/publish$/);
  await page.getByRole("dialog").getByRole("button", { name: /Publish/ }).click();
  expect((await published).status()).toBe(200);
  await expect(page.getByRole("dialog")).toContainText(/posted|published/i);
  expect(await remainingListings(page, session.token)).toBe(before - 1);

  // My rentals — unpublish with the allowance warning.
  await page.goto("/dashboard/lister/listings");
  const row = page.getByRole("row", { name: new RegExp(TITLE) });
  await expect(row).toBeVisible({ timeout: 60_000 });
  // W7g (HostListings board): row actions live in the row's "More" menu; Edit stays a button.
  const more = async (item: string) => {
    await row.getByRole("button", { name: `More actions for ${TITLE}` }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  await more("Unpublish");
  await expect(page.getByRole("dialog")).toContainText("is not returned");
  const unpublished = waitApi(page, "PATCH", /^\/api\/properties\/[^/]+\/status$/);
  await page.getByRole("dialog").getByRole("button", { name: /Unpublish/ }).last().click();
  expect((await unpublished).status()).toBe(200);

  // Publish again from the table (another allowance), then feature it.
  await more("Publish");
  const republished = waitApi(page, "PATCH", /^\/api\/properties\/[^/]+\/publish$/);
  await page.getByRole("dialog").getByRole("button", { name: /Publish/ }).click();
  expect((await republished).status()).toBe(200);
  await more("Feature");
  const featured = waitApi(page, "POST", /^\/api\/properties\/[^/]+\/feature$/);
  await page.getByRole("dialog").getByRole("button", { name: "Feature listing" }).click();
  expect((await featured).status()).toBe(200);

  // Edit (the listing stays live), then delete.
  await row.getByRole("button", { name: `Edit ${TITLE}` }).click();
  const details = page.getByRole("dialog");
  await expect(details).toBeVisible();
  const edited = waitApi(page, "PATCH", /^\/api\/properties\/[^/]+$/);
  await details.getByRole("button", { name: /Save/ }).click();
  expect((await edited).status()).toBe(200);

  await more("Delete");
  const deleted = waitApi(page, "DELETE", /^\/api\/properties\/[^/]+$/);
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  expect((await deleted).status()).toBe(200);
  await expect(page.getByRole("row", { name: new RegExp(TITLE) })).toHaveCount(0, { timeout: 30_000 });
  await ctx.close();
});
