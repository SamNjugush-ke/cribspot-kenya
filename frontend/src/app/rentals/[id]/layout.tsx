// T-050 (R-M10), W4-B3: per-listing metadata for the (client-rendered) rental page — its own title,
// description, canonical URL and share image. Only published listings are indexable; anything
// else answers as "not found" with noindex.
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { absoluteMedia, apiOrigin, summary } from "@/lib/seo";
import { breadcrumbList, jsonLdHtml } from "@/lib/structuredData";

type PublicListing = {
  id: string;
  title: string;
  description?: string | null;
  location?: string | null;
  county?: string | null;
  status?: string;
  area?: string | null;
  images?: { url: string }[];
  units?: { rent?: number | null; bedrooms?: number | null; bathrooms?: number | null }[];
};

async function fetchListing(id: string): Promise<PublicListing | null> {
  try {
    const res = await fetch(`${apiOrigin()}/api/properties/${encodeURIComponent(id)}`, { next: { revalidate: 300 } });
    if (!res.ok) return null;
    return (await res.json()) as PublicListing;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const p = await fetchListing(params.id);
  if (!p || p.status !== "PUBLISHED") {
    return { title: "Listing not found", robots: { index: false, follow: true } };
  }
  const path = `/rentals/${encodeURIComponent(p.id)}`;
  const rents = (p.units || []).map((u) => Number(u.rent)).filter((n) => Number.isFinite(n) && n > 0);
  const from = rents.length ? `From KES ${Math.min(...rents).toLocaleString("en-KE")}/month. ` : "";
  const where = [p.location, p.county].filter(Boolean).join(", ");
  const description = summary(`${from}${where ? `${where}. ` : ""}${p.description || ""}`) || "Rental listing on CribSpot Kenya.";
  const image = absoluteMedia(p.images?.[0]?.url);
  return {
    title: p.title,
    description,
    alternates: { canonical: path },
    openGraph: { type: "website", url: path, title: p.title, description, ...(image ? { images: [{ url: image, alt: p.title }] } : {}) },
    twitter: { card: image ? "summary_large_image" : "summary", title: p.title, description, ...(image ? { images: [image] } : {}) },
  };
}

/** schema.org structured data for search engines (public fields only; no lister contact). */
function jsonLd(p: PublicListing) {
  const rents = (p.units || []).map((u) => Number(u.rent)).filter((n) => Number.isFinite(n) && n > 0);
  const image = absoluteMedia(p.images?.[0]?.url);
  return {
    "@context": "https://schema.org",
    "@type": "Accommodation",
    name: p.title,
    description: summary(p.description || ""),
    url: `https://cribspot.co.ke/rentals/${encodeURIComponent(p.id)}`,
    ...(image ? { image } : {}),
    address: { "@type": "PostalAddress", addressLocality: p.area || p.location || undefined, addressRegion: p.county || undefined, addressCountry: "KE" },
    ...(p.units?.[0]?.bedrooms != null ? { numberOfBedrooms: p.units[0].bedrooms } : {}),
    ...(rents.length
      ? { offers: { "@type": "Offer", priceCurrency: "KES", price: Math.min(...rents), priceSpecification: { "@type": "UnitPriceSpecification", price: Math.min(...rents), priceCurrency: "KES", unitText: "MONTH" } } }
      : {}),
  };
}

export default async function ListingLayout({ children, params }: { children: ReactNode; params: { id: string } }) {
  const p = await fetchListing(params.id);
  return (
    <>
      {p && p.status === "PUBLISHED" ? (
        // eslint-disable-next-line react/no-danger -- JSON-LD; values are JSON-encoded, "<" escaped
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: jsonLdHtml(
              { ...jsonLd(p), "@context": undefined },
              breadcrumbList([
                { name: "Home", path: "/" },
                { name: "Rentals", path: "/rentals" },
                ...(p.county ? [{ name: p.county, path: `/rentals/search?county=${encodeURIComponent(p.county)}` }] : []),
                { name: p.title, path: `/rentals/${encodeURIComponent(p.id)}` },
              ])
            ),
          }}
        />
      ) : null}
      {children}
    </>
  );
}
