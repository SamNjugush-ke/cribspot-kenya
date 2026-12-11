import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// W5 CF-2 (A-52), rebuilt in W7c (A-63): the hub at "/" fits the viewport — no vertical or horizontal scroll — at
// every size from 320×568 up; the three panels (Rent, Stay, Own) are each one link, visible and clickable; axe
// finds no serious or critical violation. On desktop, hovering a panel grows it while the other two stay equal.
const SIZES: [number, number][] = [
  [320, 568],
  [360, 640],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1280, 600],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
];
const DOORS = [
  { name: "Rent: Browse rentals", href: "/rentals" },
  { name: "Stay: Find a stay", href: "/stays" },
  { name: "Own: Explore homes for sale", href: "/sale" },
];

test.describe("hub fits every screen", () => {
  test.setTimeout(240_000);
  for (const [w, h] of SIZES) {
    test(`${w}×${h}: no scroll, three panels reachable, no serious axe violations`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.goto("/", { waitUntil: "networkidle", timeout: 120_000 });
      await expect(page.getByRole("heading", { level: 1, name: "Find your place in Kenya." })).toBeVisible({ timeout: 60_000 });
      const m = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: window.innerHeight, sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      expect(m.sh, `scrollHeight at ${w}×${h}`).toBeLessThanOrEqual(m.ih);
      expect(m.sw, `scrollWidth at ${w}×${h}`).toBeLessThanOrEqual(m.iw);

      for (const d of DOORS) {
        const door = page.getByRole("link", { name: d.name, exact: true });
        await expect(door).toHaveAttribute("href", d.href);
        await expect(door).toBeInViewport({ ratio: 0.9 });
        await door.click({ trial: true }); // clickable: visible, stable, not covered
      }

      const axe = await new AxeBuilder({ page }).analyze();
      const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.length}`), `axe at ${w}×${h}`).toEqual([]);
    });
  }

  test("desktop: hovering Rent makes it wider while Stay and Own stay equal; leaving makes all three equal", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle", timeout: 120_000 });
    const widths = () => Promise.all(DOORS.map((d) => page.getByRole("link", { name: d.name, exact: true }).evaluate((e) => e.getBoundingClientRect().width)));
    const [r0, s0, o0] = await widths();
    expect(Math.abs(r0 - s0)).toBeLessThan(2);
    expect(Math.abs(s0 - o0)).toBeLessThan(2);
    await page.getByRole("link", { name: DOORS[0].name, exact: true }).hover();
    await expect.poll(async () => (await widths())[0] - (await widths())[1], { timeout: 5_000 }).toBeGreaterThan(100);
    const [r1, s1, o1] = await widths();
    expect(r1).toBeGreaterThan(s1);
    expect(Math.abs(s1 - o1)).toBeLessThan(2);
    await page.mouse.move(720, 40); // the header: off the panels
    await expect.poll(async () => { const [a, b] = await widths(); return Math.abs(a - b); }, { timeout: 5_000 }).toBeLessThan(2);
  });

  test("keyboard order: Rent → Stay → Own; each panel opens its landing page", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/");
    const doors = page.locator("a.hub-door-link");
    await expect(doors).toHaveCount(3, { timeout: 60_000 });
    expect(await doors.evaluateAll((els) => els.map((e) => e.getAttribute("href")))).toEqual(["/rentals", "/stays", "/sale"]);
    expect(await doors.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).toEqual(DOORS.map((d) => d.name));
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Rent", "Stay", "Own"]);
    await doors.nth(1).click();
    await expect(page).toHaveURL(/\/stays$/);
    await expect(page.getByRole("heading", { name: "Stays for a night, a weekend or a week." })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("navigation", { name: "Services" }).getByRole("link", { name: "BnB Stays" })).toHaveAttribute("aria-current", "page");
  });

  test("phone: the menu opens a sheet with the services, Log in and List your property", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.getByRole("button", { name: "Open menu" }).click();
    const sheet = page.getByRole("dialog");
    for (const name of ["Rentals", "BnB Stays", "Log in", "List your property"]) await expect(sheet.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(sheet.getByRole("link", { name: /For Sale/ })).toContainText("Soon");
  });
});

test("old result URLs answer 308 to the search pages with the same query; landing pages keep their own content", async ({ request }) => {
  for (const [from, to] of [
    ["/rentals?county=Nairobi&type=Apartment", "/rentals/search?county=Nairobi&type=Apartment"],
    ["/stays?county=Mombasa&checkIn=2027-03-10&checkOut=2027-03-12", "/stays/search?county=Mombasa&checkIn=2027-03-10&checkOut=2027-03-12"],
    ["/browse", "/rentals/search"],
    ["/featured", "/rentals/search?featured=true"],
  ]) {
    const r = await request.get(from, { maxRedirects: 0 });
    expect(r.status(), from).toBe(308);
    expect(r.headers()["location"], from).toBe(to);
  }
  for (const path of ["/rentals", "/stays", "/sale"]) expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(200);
  const rentals = await request.get("/rentals");
  expect(await rentals.text()).toContain("Houses, Bedsitters &amp; Apartments for Rent");
  const hub = await request.get("/");
  const html = await hub.text();
  expect(html).toContain("<title>CribSpot Kenya — Homes to rent, BnB stays and homes for sale</title>");
  expect(html).toContain('"@type":"WebSite"');
});

test("For Sale: Notify me subscribes the address with the for-sale interest", async ({ page }) => {
  await page.goto("/sale");
  await page.getByLabel("Your email address").fill(`sale-${Date.now()}@e2e.cribspot.test`);
  const req = page.waitForRequest((r) => r.url().includes("/api/newsletter/subscribe") && r.method() === "POST");
  await page.getByRole("button", { name: "Notify me" }).click();
  expect((await req).postDataJSON()).toMatchObject({ interest: "for-sale" });
  await expect(page.getByRole("status")).toContainText("Check your inbox", { timeout: 30_000 });
});
