import { expect, test } from "@playwright/test";
import { ANALYTICS } from "./consentState";

// W7-5 (T-124): run with "Accept all"; consent.spec.ts checks the non-personalised ads before consent (A-61).
test.use({ storageState: ANALYTICS });

// T-056 (D-29 → A-43): AdSense on content pages only; never on sign-in, account, dashboard or payment pages.
const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };
const adsense = (page: import("@playwright/test").Page) => page.locator("script#adsense-script");

test("content pages load AdSense; auth, pricing and dashboard pages do not", async ({ page }) => {
  for (const path of ["/rentals", "/rentals/search", "/blog", "/rentals/e2e-published-listing"]) {
    await page.goto(path);
    await expect(adsense(page), path).toHaveCount(1);
    await expect(page.locator("body")).toHaveAttribute("data-ads", "on");
  }
  // W5 CF-2: the hub at "/" fits the screen and carries no ads.
  for (const path of ["/", "/login", "/signup", "/forgot-password", "/pricing", "/list-property"]) {
    await page.goto(path);
    await expect(adsense(page), path).toHaveCount(0);
    await expect(page.locator("body")).toHaveAttribute("data-ads", "off");
  }
  // sign in and land on the dashboard: marked as ad-free
  await page.goto("/login");
  const main = page.getByRole("main");
  await main.locator('input[type="email"]').fill(LISTER.email);
  await main.locator('input[type="password"]').fill(LISTER.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  await expect(page.locator("body")).toHaveAttribute("data-ads", "off");
});
