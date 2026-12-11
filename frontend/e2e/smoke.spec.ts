import { expect, test } from "@playwright/test";

// Must match backend/test/e2e/fixtures.ts
const PUBLISHED = { id: "e2e-published-listing", title: "E2E Published Test Listing" };
const DRAFT = { id: "e2e-draft-listing", title: "E2E Draft Test Listing" };

test("home page renders", async ({ page, request }) => {
  // next dev compiles "/" on its first request, which can take minutes on a cold machine.
  // Warm it up first (any answer, retried until the server responds), then assert as before.
  test.setTimeout(240_000);
  await expect
    .poll(async () => (await request.get("/", { timeout: 180_000 }).catch(() => null))?.status() ?? 0, { timeout: 200_000 })
    .toBeGreaterThan(0);
  const res = await page.goto("/", { timeout: 120_000 });
  expect(res?.status()).toBe(200);
  await expect(page).toHaveTitle(/CribSpot/i);
  await expect(page.locator("body")).toBeVisible();
});

test("browse shows the published listing only", async ({ page }) => {
  await page.goto("/rentals/search");
  await expect(page.getByText(PUBLISHED.title).first()).toBeVisible();
  await expect(page.getByText(DRAFT.title)).toHaveCount(0);
});

test("detail page shows the listing title", async ({ page }) => {
  await page.goto(`/rentals/${PUBLISHED.id}`);
  await expect(page.getByText(PUBLISHED.title).first()).toBeVisible();
});

test("login page renders", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("main").locator('input[type="email"]')).toBeVisible();
  await expect(page.getByRole("button", { name: /sign in/i })).toBeVisible();
});

// ---- Security headers and a signed-in walkthrough (T-013) ----
const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };

test("web pages carry the security headers", async ({ page }) => {
  const res = await page.goto("/");
  const h = res!.headers();
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(h["permissions-policy"]).toContain("camera=()");
  expect(h["content-security-policy"]).toBe("frame-ancestors 'none'");
  expect(h["content-security-policy-report-only"]).toContain("default-src 'self'");
  expect(h["x-powered-by"]).toBeUndefined();
});

test("a lister can sign in and open the dashboard with the headers active", async ({ page }) => {
  await page.goto("/login");
  const main = page.getByRole("main");
  await main.locator('input[type="email"]').fill(LISTER.email);
  await main.locator('input[type="password"]').fill(LISTER.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/dashboard\/lister/, { timeout: 60_000 });
  // W7e (A-65): the host overview greets the lister (DashHost board).
  await expect(page.getByRole("heading", { level: 1, name: /^(Hello, |Your overview)/ })).toBeVisible();
});
