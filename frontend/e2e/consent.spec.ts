import { expect, test } from "@playwright/test";

// W7-5 (T-124), A-61 (W7c): until the visitor chooses, no analytics run (no first-party visit events, no GA) and
// ads on content pages are NON-personalised; "Essential only" keeps it that way; "Accept all" allows analytics and
// personalised ads; "Cookie choices" in the footer asks again.
test.use({ storageState: { cookies: [], origins: [] } });

// What the page tells AdSense before its script loads (A-61). Read from the inline script, because once Google's
// adsbygoogle.js has loaded it replaces window.adsbygoogle and the flag is no longer readable there.
const npa = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const m = document.getElementById("adsense-npa")?.textContent?.match(/requestNonPersonalizedAds = (\d)/);
    return m ? Number(m[1]) : undefined;
  });

test("non-personalised ads and no analytics before consent; Essential only keeps that; Accept all personalises", async ({ page }) => {
  const events: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/events")) events.push(r.postData() ?? "");
  });
  await page.goto("/rentals/search");
  const banner = page.getByRole("region", { name: "Cookie choices" });
  await expect(banner).toBeVisible();
  await expect(page.locator("script#adsense-script")).toHaveCount(1);
  await expect.poll(() => npa(page)).toBe(1);
  await page.goto("/rentals/e2e-published-listing");
  await page.waitForTimeout(1500);
  expect(events, "no visit events before a choice").toEqual([]);

  await banner.getByRole("button", { name: "Essential only" }).click();
  await expect(banner).toBeHidden();
  await page.reload();
  await page.waitForTimeout(1500);
  await expect(page.locator("script#adsense-script")).toHaveCount(1);
  await expect.poll(() => npa(page)).toBe(1);
  expect(events, "no visit events with Essential only").toEqual([]);

  // Ask again from the footer and accept.
  await page.getByRole("button", { name: "Cookie choices" }).click();
  await page.getByRole("region", { name: "Cookie choices" }).getByRole("button", { name: "Accept all" }).click();
  await page.reload();
  await expect(page.locator("script#adsense-script")).toHaveCount(1);
  await expect.poll(() => npa(page)).toBe(0);
  await expect.poll(() => events.some((e) => e.includes('"listing_viewed"') && e.includes("e2e-published-listing")), { timeout: 15_000 }).toBe(true);
  expect(events.join(" ")).not.toMatch(/@|254\d{9}/); // ids only
});
