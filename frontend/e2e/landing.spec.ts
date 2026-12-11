import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// W7d (A-64): the Rentals and BnB Stays landing pages rebuilt to the approved design, with the new public header
// and footer. Real data from the e2e fixtures (one published rental, one published stay).
async function axeClean(page: Page, where: string) {
  const axe = await new AxeBuilder({ page }).analyze();
  const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`), `axe on ${where}`).toEqual([]);
}
const columns = (page: Page, label: string) =>
  page.getByRole("list", { name: label }).evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length);

test.describe("landing pages", () => {
  test.setTimeout(240_000);

  test("/rentals: header, hero search, types, new rentals, counties with constituencies, footer; axe clean", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/rentals", { waitUntil: "networkidle", timeout: 120_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Your next home,\s*by the month\./, { timeout: 60_000 });
    const services = page.getByRole("navigation", { name: "Services" }).first();
    await expect(services.getByRole("link", { name: "Rentals" })).toHaveAttribute("aria-current", "page");
    await expect(services.getByRole("link", { name: /For Sale/ })).toContainText("Soon");
    await expect(page.getByRole("banner").getByRole("link", { name: "List your property" })).toBeVisible();

    // Nine unit types in one row at ≥ 1280 px; each links to the search with its type.
    expect(await columns(page, "Unit types")).toBe(9);
    await expect(page.getByRole("list", { name: "Unit types" }).getByRole("link", { name: "Bedsitter" })).toHaveAttribute("href", "/rentals/search?type=Bedsitter");

    // New rentals: real fixture data; the grid stretches to the number of cards (≤ 5 per row).
    const newRentals = page.getByRole("list", { name: "New rentals" });
    const n = await newRentals.getByRole("listitem").count();
    expect(n).toBeGreaterThan(0);
    expect(await columns(page, "New rentals")).toBe(Math.min(n, 5));
    await expect(newRentals.getByRole("button", { name: /^Save / }).first()).toBeVisible();

    // Ten county tiles; one opens its constituencies.
    const tiles = page.getByRole("list", { name: "Counties" }).getByRole("button");
    await expect(tiles).toHaveCount(10);
    const first = tiles.first();
    await expect(first).toHaveAttribute("aria-expanded", "false");
    await first.click();
    await expect(first).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("link", { name: /^All \(\d+\)$/ })).toBeVisible();

    await expect(page.getByRole("contentinfo").getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    await expect(page.getByRole("contentinfo").getByRole("link", { name: "Salotech" })).toHaveAttribute("href", "https://www.salotech.co.ke");
    await axeClean(page, "/rentals 1440");

    // The search goes to the existing search page with today's query names.
    await page.getByRole("combobox", { name: "Type" }).click();
    await page.getByRole("option", { name: "Apartment" }).click();
    await page.getByRole("search", { name: "Search rentals" }).getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/rentals\/search\?type=Apartment$/);
  });

  test("/rentals on a phone: no sideways scroll, collage hidden, menu sheet; axe clean", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/rentals", { waitUntil: "networkidle", timeout: 120_000 });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60_000 });
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    expect(m.sw).toBeLessThanOrEqual(m.iw);
    expect(await page.locator(".lp-collage").isVisible()).toBe(false);
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("dialog").getByRole("link", { name: "Log in" })).toBeVisible();
    await page.keyboard.press("Escape");
    await axeClean(page, "/rentals 390");
  });

  test("/stays: search pill with date and guest pickers, kinds, weekend stays, steps, host band; axe clean", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/stays", { waitUntil: "networkidle", timeout: 120_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Stays for a night, a weekend or a week." })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("navigation", { name: "Services" }).first().getByRole("link", { name: "BnB Stays" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("banner").getByRole("link", { name: "Host your place" })).toBeVisible();

    // Stays (weekend totals when free those nights, else nightly prices) and kinds of stay.
    const stays = page.getByRole("list", { name: "Stays" });
    await expect(stays.getByRole("listitem").first()).toBeVisible();
    await expect(page.getByRole("radio", { name: "All stays" })).toHaveAttribute("aria-checked", "true");

    // Five destinations, three steps with the approved copy, the host band naming all three payment timings.
    await expect(page.getByRole("list", { name: "Destinations" }).getByRole("link")).toHaveCount(5);
    expect(await columns(page, "Steps")).toBe(3);
    await expect(page.getByText("now with M-PESA through CribSpot, on arrival, or at check-out")).toBeVisible();
    await expect(page.getByText("through CribSpot into your wallet, on arrival, or at check-out")).toBeVisible();
    await axeClean(page, "/stays 1440");

    // Keyboard: the date range opens a calendar; guests is a stepper; the search keeps the query names.
    await page.getByRole("button", { name: /^Check-in/ }).focus();
    await page.keyboard.press("Enter");
    const cal = page.getByRole("dialog");
    await expect(cal.getByRole("grid")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Guests/ }).click();
    await page.getByRole("button", { name: "One guest fewer" }).click();
    await page.keyboard.press("Escape");
    await page.getByLabel("Where", { exact: true }).fill("Nairobi");
    await page.getByRole("search", { name: "Search stays" }).getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/stays\/search\?county=Nairobi&guests=1$/);
  });

  test("/stays on a phone: stacked search, no sideways scroll; axe clean", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/stays", { waitUntil: "networkidle", timeout: 120_000 });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60_000 });
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    expect(m.sw).toBeLessThanOrEqual(m.iw);
    await axeClean(page, "/stays 390");
  });
});
