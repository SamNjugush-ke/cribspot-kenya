import { expect, test } from "@playwright/test";

// T-044 (D-34): the footer newsletter form asks for confirmation; the confirm page acts only on a button press.
test("newsletter: footer asks to confirm by email; an invalid link is reported", async ({ page }) => {
  await page.goto("/rentals"); // W5 CF-2: the hub at "/" has a one-line footer; the full footer is on every other page
  const footer = page.locator("footer");
  await footer.getByLabel("Email address").fill(`reader-${Date.now()}@example.com`);
  await footer.getByRole("button", { name: "Subscribe" }).click();
  await expect(footer.getByText(/Check your inbox/)).toBeVisible({ timeout: 15_000 });

  await page.goto("/subscriptions/confirm?type=newsletter&token=" + "x".repeat(43));
  await expect(page.getByRole("heading", { name: "Confirm your subscription" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("This link is invalid or has expired.")).toBeVisible({ timeout: 15_000 });
});
