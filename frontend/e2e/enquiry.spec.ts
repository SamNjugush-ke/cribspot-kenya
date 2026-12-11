import { expect, test, type Page } from "@playwright/test";
import { ESSENTIAL } from "./consentState";

// R-M25: a signed-in visitor's "Send a message" on a listing reaches the lister's inbox.
// Accounts exist only in the test database (backend/test/e2e/fixtures.ts).
const RENTER = { email: "e2e-renter@e2e.cribspot.test", password: "e2e-Renter-only-in-test-db" };
const LISTER = { email: "e2e-lister@e2e.cribspot.test", password: "e2e-Lister-only-in-test-db" };
const LISTING = { id: "e2e-published-listing", title: "E2E Published Test Listing" };

async function signIn(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  const main = page.getByRole("main");
  await main.locator('input[type="email"]').fill(who.email);
  await main.locator('input[type="password"]').fill(who.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
}

test("a renter's enquiry from a listing page arrives in the lister's messages", async ({ browser }) => {
  const text = `Is it available? (${Date.now()})`;

  const renter = await (await browser.newContext({ storageState: ESSENTIAL })).newPage();
  await signIn(renter, RENTER);
  // Search → card → detail (W4-B7 rental journey).
  await renter.goto("/rentals/search?county=Nairobi");
  await renter.getByRole("link", { name: LISTING.title }).first().click();
  await renter.waitForURL(new RegExp(`/rentals/${LISTING.id}`), { timeout: 60_000 });
  await renter.getByRole("button", { name: "Send a message" }).first().click();
  const dialog = renter.getByRole("dialog");
  await dialog.locator("textarea").fill(text);
  await dialog.getByRole("button", { name: /^Send/ }).click();
  // U-20: a visible confirmation with the way to the reply.
  await expect(renter.getByRole("status").filter({ hasText: "Message sent. Replies appear in Messages." })).toBeVisible({ timeout: 15_000 });
  await expect(renter.getByRole("link", { name: "Open Messages" })).toHaveAttribute("href", "/dashboard/messages");

  const lister = await (await browser.newContext({ storageState: ESSENTIAL })).newPage();
  await signIn(lister, LISTER);
  await lister.goto("/dashboard/messages");
  await lister.getByText(LISTING.title).first().click();
  await expect(lister.getByText(text).first()).toBeVisible({ timeout: 15_000 }); // thread preview and message pane
});
