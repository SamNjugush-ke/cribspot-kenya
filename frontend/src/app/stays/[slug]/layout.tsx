// W4-B3: per-stay metadata for the (client-rendered) stay page — title, description, canonical URL and share
// image from the public API (approximate location only). Unknown or hidden stays answer "not found", noindex.
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { absoluteMedia, apiOrigin, SITE_URL, summary } from "@/lib/seo";
import { breadcrumbList, jsonLdHtml } from "@/lib/structuredData";

type PublicStay = { slug: string; title: string; description?: string | null; area?: string | null; county?: string | null; nightlyPriceKes?: number; maxGuests?: number; bedrooms?: number | null; photos?: { url: string; position: number }[]; amenities?: string[] };

async function fetchStay(slug: string): Promise<PublicStay | null> {
  try {
    const res = await fetch(`${apiOrigin()}/api/stays/${encodeURIComponent(slug)}`, { next: { revalidate: 300 } });
    return res.ok ? ((await res.json()) as PublicStay) : null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const s = await fetchStay(params.slug);
  if (!s) return { title: "Stay not found", robots: { index: false, follow: true } };
  const path = `/stays/${encodeURIComponent(s.slug)}`;
  const where = [s.area, s.county].filter(Boolean).join(", ");
  const price = s.nightlyPriceKes ? `KES ${s.nightlyPriceKes.toLocaleString("en-KE")}/night. ` : "";
  const description = summary(`${price}${where ? `${where}. ` : ""}${s.description || ""}`) || "BnB stay on CribSpot Kenya.";
  const image = absoluteMedia([...(s.photos ?? [])].sort((a, b) => a.position - b.position)[0]?.url);
  return {
    title: s.title,
    description,
    alternates: { canonical: path },
    openGraph: { type: "website", url: path, title: s.title, description, ...(image ? { images: [{ url: image, alt: s.title }] } : {}) },
    twitter: { card: image ? "summary_large_image" : "summary", title: s.title, description, ...(image ? { images: [image] } : {}) },
  };
}

/** W7-3 (T-122): the Accommodation with its nightly Offer, inside the LodgingBusiness that rents it. Approximate area only. */
function stayJsonLd(s: PublicStay) {
  const url = `${SITE_URL}/stays/${encodeURIComponent(s.slug)}`;
  const image = absoluteMedia([...(s.photos ?? [])].sort((a, b) => a.position - b.position)[0]?.url);
  const address = { "@type": "PostalAddress", ...(s.area ? { addressLocality: s.area } : {}), ...(s.county ? { addressRegion: s.county } : {}), addressCountry: "KE" };
  return [
    {
      "@type": "LodgingBusiness",
      "@id": `${url}#lodging`,
      name: s.title,
      url,
      ...(image ? { image } : {}),
      address,
      ...(s.nightlyPriceKes ? { priceRange: `KES ${s.nightlyPriceKes.toLocaleString("en-KE")} per night` } : {}),
      ...(s.amenities?.length ? { amenityFeature: s.amenities.slice(0, 20).map((n) => ({ "@type": "LocationFeatureSpecification", name: n, value: true })) } : {}),
    },
    {
      "@type": "Accommodation",
      name: s.title,
      description: summary(s.description || "") ?? s.title,
      url,
      ...(image ? { image } : {}),
      address,
      containedInPlace: { "@id": `${url}#lodging` },
      ...(s.maxGuests ? { occupancy: { "@type": "QuantitativeValue", maxValue: s.maxGuests } } : {}),
      ...(s.bedrooms != null ? { numberOfBedrooms: s.bedrooms } : {}),
      ...(s.nightlyPriceKes
        ? { offers: { "@type": "Offer", url, priceCurrency: "KES", price: s.nightlyPriceKes, availability: "https://schema.org/InStock", priceSpecification: { "@type": "UnitPriceSpecification", price: s.nightlyPriceKes, priceCurrency: "KES", unitText: "NIGHT" } } }
        : {}),
    },
    breadcrumbList([
      { name: "Home", path: "/" },
      { name: "BnB Stays", path: "/stays" },
      ...(s.county ? [{ name: s.county, path: `/stays/search?county=${encodeURIComponent(s.county)}` }] : []),
      { name: s.title, path: `/stays/${encodeURIComponent(s.slug)}` },
    ]),
  ];
}

export default async function StayLayout({ children, params }: { children: ReactNode; params: { slug: string } }) {
  const s = await fetchStay(params.slug);
  return (
    <>
      {s ? (
        // eslint-disable-next-line react/no-danger -- JSON-LD; values are JSON-encoded, "<" escaped
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(...stayJsonLd(s)) }} />
      ) : null}
      {children}
    </>
  );
}
