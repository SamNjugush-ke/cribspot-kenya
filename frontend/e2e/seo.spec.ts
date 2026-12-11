import { expect, test } from "@playwright/test";

// T-050 (R-M10, R-M22): per-page canonical and titles; no 404s for the manifest, icons and share image.
const LISTING = { id: "e2e-published-listing", title: "E2E Published Test Listing" };
const canonical = (page: import("@playwright/test").Page) => page.locator('link[rel="canonical"]').getAttribute("href");

test("pages carry their own canonical URL, not the home page's", async ({ page }) => {
  await page.goto("/");
  expect(await canonical(page)).toBe("https://cribspot.co.ke");
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#004AAD");

  // W4 (D-27) / W5 CF-2: /browse redirects permanently to the rentals search; /rentals is the landing page.
  await page.goto("/browse");
  await expect(page).toHaveURL(/\/rentals\/search$/);
  expect(await canonical(page)).toBe("https://cribspot.co.ke/rentals/search");
  await page.goto("/rentals");
  expect(await canonical(page)).toBe("https://cribspot.co.ke/rentals");
  await page.goto("/stays");
  expect(await canonical(page)).toBe("https://cribspot.co.ke/stays");

  await page.goto(`/properties/${LISTING.id}`);
  await expect(page).toHaveURL(new RegExp(`/rentals/${LISTING.id}$`));
  expect(await canonical(page)).toBe(`https://cribspot.co.ke/rentals/${LISTING.id}`);
  await expect(page).toHaveTitle(new RegExp(LISTING.title));
  expect(await page.locator('meta[property="og:url"]').getAttribute("content")).toBe(`https://cribspot.co.ke/rentals/${LISTING.id}`);
  const ld = await nodes(page);
  const acc = ld.find((n) => n["@type"] === "Accommodation")!;
  expect(acc.offers.priceCurrency).toBe("KES");

  await page.goto("/rentals/e2e-draft-listing");
  expect(await page.locator('meta[name="robots"]').getAttribute("content")).toContain("noindex");
});

test("manifest, icons and the share image resolve", async ({ request }) => {
  for (const path of ["/manifest.json", "/site.webmanifest", "/apple-touch-icon.png", "/icon.png", "/favicon-180x180.png", "/opengraph-image", "/og-image.png"]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
  }
  const og = await request.get("/opengraph-image");
  expect(og.headers()["content-type"]).toContain("image/png");
  const manifest = await (await request.get("/manifest.json")).json();
  expect(manifest.theme_color).toBe("#004AAD");
});


/* ------------------------- W7-3 (T-122): sitemaps, robots, structured data, redirects ------------------------- */

type Node = Record<string, any>;
async function nodes(page: import("@playwright/test").Page): Promise<Node[]> {
  const out: Node[] = [];
  for (const t of await page.locator('script[type="application/ld+json"]').allTextContents()) {
    const j = JSON.parse(t);
    out.push(...(Array.isArray(j["@graph"]) ? j["@graph"] : [j]));
  }
  return out;
}
/** Required properties per schema.org type (Google's rich-result requirements where they exist). */
const REQUIRED: Record<string, string[]> = {
  Organization: ["name", "url"],
  WebSite: ["url", "name"],
  Accommodation: ["name", "url", "address"],
  LodgingBusiness: ["name", "url", "address"],
  Offer: ["price", "priceCurrency"],
  BreadcrumbList: ["itemListElement"],
  Article: ["headline", "url", "publisher", "author"],
  ListItem: ["position", "name", "item"],
};
function validate(n: Node, where: string, problems: string[]) {
  const type = n["@type"];
  for (const k of REQUIRED[type] ?? []) if (n[k] === undefined || n[k] === null || n[k] === "") problems.push(`${where}: ${type} missing ${k}`);
  if (type === "BreadcrumbList") n.itemListElement.forEach((li: Node, i: number) => { validate(li, `${where} crumb ${i + 1}`, problems); if (li.position !== i + 1) problems.push(`${where}: crumb ${i + 1} position ${li.position}`); if (!/^https:\/\/cribspot\.co\.ke\//.test(li.item)) problems.push(`${where}: crumb ${i + 1} not absolute`); });
  if (n.offers) validate({ "@type": "Offer", ...n.offers }, `${where} offer`, problems);
  if (n.offers && typeof n.offers.price !== "number") problems.push(`${where}: offer price is not a number`);
  if (n.address && n.address.addressCountry !== "KE") problems.push(`${where}: address country`);
  for (const k of ["telephone", "email", "geo", "latitude", "longitude"]) if (k in n) problems.push(`${where}: ${type} exposes ${k}`);
}

test("structured data: Organization/WebSite, rental Accommodation+Offer, stay LodgingBusiness+Accommodation+Offer, BreadcrumbList; no contact or exact location", async ({ page }) => {
  const problems: string[] = [];
  const expectTypes: Array<[string, string[]]> = [
    ["/", ["Organization", "WebSite"]],
    [`/rentals/${LISTING.id}`, ["Accommodation", "BreadcrumbList"]],
    ["/stays/e2e-garden-stay", ["LodgingBusiness", "Accommodation", "BreadcrumbList"]],
  ];
  for (const [url, types] of expectTypes) {
    await page.goto(url);
    const ns = await nodes(page);
    for (const t of types) if (!ns.some((n) => n["@type"] === t)) problems.push(`${url}: no ${t}`);
    ns.forEach((n) => validate(n, url, problems));
  }
  const stay = (await nodes(page)).find((n) => n["@type"] === "Accommodation")!;
  expect(stay.offers.priceSpecification.unitText).toBe("NIGHT");
  expect(problems).toEqual([]);
  // The validator itself catches a broken node.
  const caught: string[] = [];
  validate({ "@type": "Accommodation", name: "x", url: "u", address: { addressCountry: "KE" }, offers: { priceCurrency: "KES", price: "1" }, telephone: "254" }, "probe", caught);
  expect(caught).toEqual(["probe: offer price is not a number", "probe: Accommodation exposes telephone"]);
});

test("sitemap index → one sitemap per type, published items only, each with lastmod; robots keeps dashboards and filtered search out", async ({ request }) => {
  const index = await (await request.get("/sitemap.xml")).text();
  const children = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  expect(children).toEqual(["static", "rentals", "stays", "blog"].map((t) => `https://cribspot.co.ke/sitemaps/${t}.xml`));
  const counts: Record<string, number> = {};
  for (const t of ["static", "rentals", "stays", "blog"]) {
    const res = await request.get(`/sitemaps/${t}.xml`);
    expect(res.status(), t).toBe(200);
    expect(res.headers()["content-type"]).toContain("xml");
    const xml = await res.text();
    const urls = [...xml.matchAll(/<url>(.*?)<\/url>/g)].map((m) => m[1]);
    counts[t] = urls.length;
    for (const u of urls) expect(u, `${t} entry has lastmod`).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}T/);
  }
  console.log(`[seo] sitemap URL counts ${JSON.stringify(counts)}`);
  const rentals = await (await request.get("/sitemaps/rentals.xml")).text();
  expect(rentals).toContain(`/rentals/${LISTING.id}<`);
  expect(rentals).not.toContain("e2e-draft-listing");
  expect(await (await request.get("/sitemaps/stays.xml")).text()).toContain("/stays/e2e-garden-stay<");
  expect((await request.get("/sitemaps/nope.xml")).status()).toBe(404);
  const robots = await (await request.get("/robots.txt")).text();
  for (const rule of ["Disallow: /dashboard", "Disallow: /rentals/search?", "Disallow: /stays/search?", "Sitemap: https://cribspot.co.ke/sitemap.xml"]) expect(robots).toContain(rule);
});

test("old URLs still land on the right content with 308", async ({ request }) => {
  const cases: Array<[string, RegExp]> = [
    ["/browse", /\/rentals\/search$/],
    ["/browse?county=Nairobi", /\/rentals\/search\?county=Nairobi$/],
    ["/featured", /\/rentals\/search\?featured=/],
    ["/counties/nairobi", /\/rentals\/search\?county=/],
    ["/areas/nairobi/kilimani", /\/rentals\/search\?county=nairobi&area=kilimani$/],
    [`/properties/${LISTING.id}`, new RegExp(`/rentals/${LISTING.id}$`)],
    ["/rentals?county=Nairobi", /\/rentals\/search\?county=Nairobi$/],
  ];
  for (const [from, to] of cases) {
    const res = await request.get(from, { maxRedirects: 0 });
    expect(res.status(), from).toBe(308);
    expect(res.headers()["location"], from).toMatch(to);
  }
});
