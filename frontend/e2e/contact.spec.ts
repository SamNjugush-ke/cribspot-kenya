import { expect, test } from "@playwright/test";

// W5 CF-3 (A-54): the lister's or host's phone is masked behind an eye on rentals and BnB stays, revealed in
// one format (+254 7xx xxx xxx) with tel: and WhatsApp links, and never present in list or search data.
// Fixtures: backend/test/e2e/fixtures.ts (the E2E lister's fake phone 254700000777, _test database only).
const API = "http://localhost:4100";
const LISTING = { id: "e2e-published-listing" };
const STAY = { id: "e2estaygardenfixture00001", slug: "e2e-garden-stay", title: "E2E Garden Stay" };
const SHOWN = "+254 700 000 777";

test("rental page: Show phone reveals the lister's number with call and WhatsApp links", async ({ page }) => {
  await page.goto(`/rentals/${LISTING.id}`);
  const btn = page.getByRole("button", { name: "Show phone number of the lister" });
  await expect(btn).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(SHOWN)).toHaveCount(0);
  await btn.click();
  await expect(page.getByRole("link", { name: SHOWN })).toHaveAttribute("href", "tel:+254700000777");
  await expect(page.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", "https://wa.me/254700000777");
});

test("stay page: Contact the host shows the host's name and reveals the phone behind the eye", async ({ page }) => {
  await page.goto(`/stays/${STAY.slug}`);
  const box = page.getByRole("region", { name: "Contact the host" });
  await expect(box).toBeVisible({ timeout: 60_000 });
  await expect(box).toContainText("E2E Test Lister");
  await expect(box).toContainText("••• ••• •••");
  await box.getByRole("button", { name: "Show phone number of the host" }).click();
  await expect(box.getByRole("link", { name: SHOWN })).toHaveAttribute("href", "tel:+254700000777");
});

test("privacy: the phone is in no list or search response", async ({ request }) => {
  for (const path of ["/api/stays", `/api/stays/${STAY.slug}`, "/api/properties?status=PUBLISHED", `/api/properties/${LISTING.id}`]) {
    const r = await request.get(`${API}${path}`);
    expect(r.ok(), path).toBeTruthy();
    const body = await r.text();
    expect(body, path).not.toContain("700000777");
    expect(body, path).not.toContain('"phone"');
  }
});
