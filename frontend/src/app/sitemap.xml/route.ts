// W7-3 (T-122): the sitemap index — one child sitemap per content type (lib/sitemaps.ts).
import { indexXml, xmlResponse } from "@/lib/sitemaps";

export const revalidate = 3600;

export async function GET() {
  return xmlResponse(await indexXml());
}
