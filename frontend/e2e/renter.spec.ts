import { expect, test, type Page } from "@playwright/test";

// T-043 (R-M21): the renter workspace has real pages behind every link.
// Accounts exist only in the test database (backend/test/e2e/fixtures.ts).
const RENTER = { email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db" };
const LISTING = { id: "e2e-published-listing", title: "E2E Published Test Listing" };
const API = "http://localhost:4100";

async function signIn(page: Page) {
  await page.goto("/login");
  const main = page.getByRole("main");
  await main.locator('input[type="email"]').fill(RENTER.email);
  await main.locator('input[type="password"]').fill(RENTER.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/dashboard\/customer/, { timeout: 60_000 });
}

test("a renter sees saved listings, can remove one, and every workspace link works", async ({ page }) => {
  test.setTimeout(240_000); // first visits compile several new workspace routes under next dev
  await signIn(page);
  const token = await page.evaluate(() => localStorage.getItem("rk_token"));
  await page.request.delete(`${API}/api/favorites/${LISTING.id}`, { headers: { Authorization: `Bearer ${token}` } });
  const add = await page.request.post(`${API}/api/favorites/${LISTING.id}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(add.ok()).toBeTruthy();

  await page.goto("/dashboard/customer");
  // W7e (A-65): the overview board — requests in progress and the Saved tile.
  await expect(page.getByRole("heading", { name: "Requests in progress" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("main").getByRole("link", { name: /^Saved\b/ })).toBeVisible();
  await page.goto("/dashboard/customer/saved");
  await expect(page.getByRole("link", { name: LISTING.title })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("You have not saved any listings yet.")).toBeVisible({ timeout: 15_000 });

  for (const path of ["/dashboard/customer", "/dashboard/customer/saved", "/dashboard/customer/settings", "/dashboard/messages", "/dashboard/profile", "/dashboard/trips", "/dashboard/customer/alerts", "/dashboard/notifications"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBeLessThan(400);
    await expect(page.getByText("This page could not be found")).toHaveCount(0);
  }
  await page.goto("/dashboard/customer/settings");
  await expect(page.getByRole("button", { name: "Save profile" })).toBeVisible();
  await expect(page.getByText("Metric")).toHaveCount(0);
});
