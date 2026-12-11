// frontend/src/lib/sitemaps.ts — W7-3 (T-122): the sitemap index (/sitemap.xml) and one sitemap per content type
// (/sitemaps/static.xml, rentals.xml, stays.xml, blog.xml). Only published items; every entry has a lastmod.
// The API origin comes from the environment (localhost in development); before W7 the production API was the
// fallback, so a local build listed production data.
import { apiOrigin, SITE_URL } from "./seo";

export const SITEMAP_TYPES = ["static", "rentals", "stays", "blog"] as const;
export type SitemapType = (typeof SITEMAP_TYPES)[number];
export type SitemapEntry = { loc: string; lastmod: string; changefreq?: string; priority?: number };

/** A sitemap file holds at most 50,000 URLs. */
const MAX_URLS = 45_000;

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { next: { revalidate: 3600 } });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

async function allPages<T>(url: (page: number) => string, pick: (body: any) => { items: T[]; totalPages: number }): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; out.length < MAX_URLS; page++) {
    const body = await getJson<any>(url(page));
    if (!body) break;
    const { items, totalPages } = pick(body);
    out.push(...items);
    if (items.length === 0 || page >= totalPages) break;
  }
  return out.slice(0, MAX_URLS);
}

const day = (d: string | Date | null | undefined) => {
  const t = d ? new Date(d) : new Date();
  return (Number.isNaN(t.getTime()) ? new Date() : t).toISOString();
};

/** The public pages worth indexing; a fixed lastmod (the build) for pages without data. */
const STATIC: Array<[string, string, number]> = [
  ["/", "daily", 1],
  ["/rentals", "daily", 0.9],
  ["/rentals/search", "daily", 0.8],
  ["/stays", "daily", 0.9],
  ["/stays/search", "daily", 0.8],
  ["/sale", "monthly", 0.5],
  ["/pricing", "monthly", 0.7],
  ["/list-property", "monthly", 0.7],
  ["/blog", "weekly", 0.8],
  ["/about", "yearly", 0.4],
  ["/contact", "yearly", 0.4],
  ["/terms", "yearly", 0.2],
];

export async function sitemapEntries(type: SitemapType): Promise<SitemapEntry[]> {
  const api = apiOrigin();
  if (type === "static") {
    const now = day(null);
    return STATIC.map(([p, changefreq, priority]) => ({ loc: `${SITE_URL}${p}`, lastmod: now, changefreq, priority }));
  }
  if (type === "rentals") {
    const items = await allPages<{ id: string; updatedAt?: string; createdAt?: string; status?: string }>(
      (page) => `${api}/api/properties?status=PUBLISHED&limit=50&page=${page}`,
      (b) => ({ items: b?.items ?? [], totalPages: Math.ceil(Number(b?.total ?? 0) / Number(b?.limit || 50)) })
    );
    return items.filter((p) => !p.status || p.status === "PUBLISHED").map((p) => ({ loc: `${SITE_URL}/rentals/${encodeURIComponent(p.id)}`, lastmod: day(p.updatedAt || p.createdAt), changefreq: "weekly", priority: 0.85 }));
  }
  if (type === "stays") {
    const items = await allPages<{ slug: string; updatedAt?: string }>(
      (page) => `${api}/api/stays?perPage=50&page=${page}`,
      (b) => ({ items: b?.items ?? [], totalPages: Math.ceil(Number(b?.total ?? 0) / Number(b?.perPage || 50)) })
    );
    return items.map((s) => ({ loc: `${SITE_URL}/stays/${encodeURIComponent(s.slug)}`, lastmod: day(s.updatedAt), changefreq: "weekly", priority: 0.85 }));
  }
  const posts = await allPages<{ id: string; slug?: string | null; publishedAt?: string | null; updatedAt?: string | null }>(
    (page) => `${api}/api/blogs?status=published&perPage=50&page=${page}`,
    (b) => ({ items: b?.items ?? [], totalPages: Number(b?.pagination?.totalPages ?? 0) })
  );
  return posts.map((b) => ({ loc: `${SITE_URL}/blog/${encodeURIComponent(b.slug || b.id)}`, lastmod: day(b.updatedAt || b.publishedAt), changefreq: "monthly", priority: 0.75 }));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function urlsetXml(entries: SitemapEntry[]): string {
  const rows = entries.map((e) => `<url><loc>${esc(e.loc)}</loc><lastmod>${e.lastmod}</lastmod>${e.changefreq ? `<changefreq>${e.changefreq}</changefreq>` : ""}${e.priority != null ? `<priority>${e.priority}</priority>` : ""}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join("\n")}\n</urlset>\n`;
}

export async function indexXml(): Promise<string> {
  const parts = await Promise.all(
    SITEMAP_TYPES.map(async (t) => {
      const entries = await sitemapEntries(t);
      const last = entries.map((e) => e.lastmod).sort().pop() ?? day(null);
      return `<sitemap><loc>${SITE_URL}/sitemaps/${t}.xml</loc><lastmod>${last}</lastmod></sitemap>`;
    })
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${parts.join("\n")}\n</sitemapindex>\n`;
}

export const xmlResponse = (body: string) => new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
