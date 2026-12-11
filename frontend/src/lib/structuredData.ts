// frontend/src/lib/structuredData.ts — W7-3 (T-122): schema.org JSON-LD builders, rendered server-side in the page
// layouts. Public fields only: never a lister's or host's contact, never a stay's exact location.
import { SITE_NAME, SITE_URL } from "./seo";

export type Crumb = { name: string; path: string };

export function breadcrumbList(crumbs: Crumb[]) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: `${SITE_URL}${c.path}` })),
  };
}

/** One <script type="application/ld+json"> body: an @graph, with "<" escaped so text can never close the tag. */
export function jsonLdHtml(...nodes: object[]): string {
  return JSON.stringify({ "@context": "https://schema.org", "@graph": nodes }).replace(/</g, "\\u003c");
}

export const organizationRef = { "@type": "Organization", "@id": `${SITE_URL}/#org`, name: SITE_NAME, url: `${SITE_URL}/` };
