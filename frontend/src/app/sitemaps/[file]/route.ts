// W7-3 (T-122): /sitemaps/static.xml, rentals.xml, stays.xml and blog.xml — published items only, each with lastmod.
import { SITEMAP_TYPES, sitemapEntries, urlsetXml, xmlResponse, type SitemapType } from "@/lib/sitemaps";

export const revalidate = 3600;

export async function GET(_req: Request, { params }: { params: { file: string } }) {
  const type = params.file.replace(/\.xml$/, "") as SitemapType;
  if (!params.file.endsWith(".xml") || !SITEMAP_TYPES.includes(type)) return new Response("Not found", { status: 404 });
  return xmlResponse(urlsetXml(await sitemapEntries(type)));
}
