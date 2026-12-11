import { expect, test } from "@playwright/test";

// W4-B7 (WCAG 2.2 AA, §18): the public pages work from the keyboard, and the focused control is visibly
// outlined. Tabs through the start of each page and checks every focused element has a visible focus style.
for (const path of ["/", "/rentals", "/rentals/search", "/stays/e2e-garden-stay"]) {
  test(`keyboard: ${path} is reachable by Tab with a visible focus outline`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible({ timeout: 60_000 });
    let checked = 0;
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return { tag: el.tagName, outline: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0, ring: cs.boxShadow !== "none", visible: r.width > 0 && r.height > 0 };
      });
      if (!info || !info.visible) continue;
      checked++;
      expect(info.outline || info.ring, `focused ${info.tag} #${i + 1} has a visible focus style`).toBeTruthy();
    }
    expect(checked).toBeGreaterThan(5);
  });
}

test("the first Tab stop is a skip link to the main content", async ({ page }) => {
  await page.goto("/rentals");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();
});
