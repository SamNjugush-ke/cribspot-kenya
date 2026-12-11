import { expect, test, type Page } from "@playwright/test";

// W5 CF-4: stay maps fit every screen. At 320, 375, 768, 1024 and 1440 px the map is never wider than its
// column; when its container grows (a sidebar collapsing, a tab opening) the map re-measures itself, so tiles
// cover it to the corners (no grey area); the mouse wheel scrolls the page until the map is clicked.
// Tiles come from OpenStreetMap; the "no grey area" check looks at the tile grid Leaflet lays out, so it
// does not depend on the tiles downloading.
const STAY = "/stays/e2e-garden-stay";

async function cornersCovered(page: Page) {
  return page.evaluate(() => {
    const map = document.querySelector('[data-testid="stay-map"] .leaflet-container') as HTMLElement | null;
    if (!map) return { ok: false, why: "no map" };
    const r = map.getBoundingClientRect();
    const tiles = Array.from(map.querySelectorAll("img.leaflet-tile")).map((t) => t.getBoundingClientRect());
    const pts = [
      [r.left + 4, r.top + 4],
      [r.right - 4, r.top + 4],
      [r.left + 4, r.bottom - 4],
      [r.right - 4, r.bottom - 4],
      [r.left + r.width / 2, r.top + r.height / 2],
    ];
    const missing = pts.filter(([x, y]) => !tiles.some((t) => x >= t.left && x <= t.right && y >= t.top && y <= t.bottom));
    return { ok: missing.length === 0, why: `${missing.length} of 5 points without a tile (map ${Math.round(r.width)}×${Math.round(r.height)})` };
  });
}

for (const width of [320, 375, 768, 1024, 1440]) {
  test(`${width} px: the stay map fits its column and has no grey area after its container grows`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(STAY);
    const map = page.getByTestId("stay-map");
    await map.scrollIntoViewIfNeeded({ timeout: 60_000 });
    await expect(map.locator(".leaflet-container")).toBeVisible({ timeout: 60_000 });

    const box = await map.evaluate((el) => {
      const fig = el.closest("figure")!.parentElement!;
      return { map: el.getBoundingClientRect().width, parent: fig.getBoundingClientRect().width, vw: window.innerWidth, doc: document.documentElement.scrollWidth };
    });
    expect(box.map).toBeLessThanOrEqual(box.parent + 0.5);
    expect(box.doc).toBeLessThanOrEqual(box.vw);
    await expect.poll(() => cornersCovered(page).then((c) => c.ok)).toBe(true);

    // The container shrinks, then grows back (no window resize): the map must follow.
    await map.evaluate((el) => ((el.closest("figure") as HTMLElement).style.width = "40%"));
    await page.waitForTimeout(400);
    await map.evaluate((el) => ((el.closest("figure") as HTMLElement).style.width = ""));
    await expect.poll(async () => (await cornersCovered(page)).why, { timeout: 10_000 }).toMatch(/^0 of 5/);
  });
}

test("the wheel scrolls the page over the map until the map is clicked", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto(STAY);
  const container = page.getByTestId("stay-map").locator(".leaflet-container");
  await container.scrollIntoViewIfNeeded({ timeout: 60_000 });
  await expect(container).toBeVisible({ timeout: 60_000 });
  const b = (await container.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
  await expect(page.getByTestId("map-wheel-hint")).toHaveText("Click to zoom with the wheel");

  // After a click the wheel zooms the map instead of scrolling the page.
  const b2 = (await container.boundingBox())!;
  await page.mouse.click(b2.x + b2.width / 2, b2.y + b2.height / 2);
  const zooms = () => page.evaluate(() => Array.from(document.querySelectorAll(".leaflet-container img.leaflet-tile")).map((t) => (t as HTMLImageElement).src.match(/\/(\d+)\/\d+\/\d+\.png/)?.[1]).filter(Boolean));
  expect(await zooms()).toContain("14"); // the approximate-area map opens at zoom 14
  const y = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await zooms()).some((z) => Number(z) > 14), { timeout: 10_000 }).toBe(true); // zoomed in
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
});
