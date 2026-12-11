// frontend/src/lib/landing.ts — W7d (A-64): the data behind the Rentals and BnB Stays landing pages, read on the
// server from the existing public endpoints and revalidated every 5 minutes. Every list is real data; a section
// with nothing to show is hidden, except the county lists, which show 0 counts as in the approved design.
import { apiOrigin } from "@/lib/seo";
import { placeLine, bedroomsText } from "@/lib/format";
import { STAY_TYPE_LABEL, addDays, todayNairobi, type StayType } from "@/lib/stays";

export const LANDING_REVALIDATE = 300;

/** The nine unit types of "Browse by type" and the hero's Type select (approved design order). */
export const RENTAL_TYPES = ["Bedsitter", "Studio", "Apartment", "Bungalow", "Townhouse", "Mansion", "Hostel", "Shop", "Office"] as const;

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(`${apiOrigin()}${path}`, { next: { revalidate: LANDING_REVALIDATE } });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

/** A listing card, display data only (serialisable for client components). */
export type LandingCard = {
  id: string; // property id (favourites) or stay id
  href: string;
  title: string;
  place: string;
  meta: string;
  photo: string | null; // "/uploads/..." or an absolute URL; resolved by the card
  badge: string | null;
  priceKes: number;
  totalKes: number | null; // stays: the total for the weekend dates
  kinds?: string[]; // stays: the "Kinds of stay" this card belongs to
};

// ---------------------------------------------------------------------------------------------- Rentals

type Rental = {
  id: string;
  title: string;
  featured?: boolean;
  area?: string | null;
  county?: string | null;
  location?: string | null;
  units?: { rent: number; bedrooms: number | null; bathrooms: number | null; type: string | null }[];
  images?: { url: string }[];
};

function rentalCard(r: Rental): LandingCard | null {
  const units = (r.units ?? []).filter((u) => Number(u.rent) > 0);
  if (!units.length) return null;
  const u = units.slice().sort((a, b) => a.rent - b.rent)[0];
  const first = bedroomsText(u.type, u.bedrooms) ?? u.type ?? "Rental";
  const baths = typeof u.bathrooms === "number" ? `${u.bathrooms} bathroom${u.bathrooms === 1 ? "" : "s"}` : null;
  return {
    id: r.id,
    href: `/rentals/${r.id}`,
    title: r.title,
    place: placeLine([r.area || r.location, r.county]),
    meta: [first, baths].filter(Boolean).join(", "),
    photo: r.images?.[0]?.url ?? null,
    badge: r.featured ? "Featured" : null,
    priceKes: u.rent,
    totalKes: null,
  };
}

/** "New this week": the 10 newest published rentals (the list API returns the newest first). */
export async function newestRentals(): Promise<LandingCard[]> {
  const r = await getJson<{ items?: Rental[] }>("/api/properties?status=PUBLISHED&limit=10");
  return (r?.items ?? []).map(rentalCard).filter((c): c is LandingCard => !!c);
}

export type CountyCount = { county: string; count: number };

/** Counties shown with 0 when fewer than 10 have listings (the approved design shows them). */
const POPULAR_COUNTIES = ["Nairobi", "Mombasa", "Kisumu", "Nakuru", "Kiambu", "Machakos", "Kajiado", "Uasin Gishu", "Kilifi", "Nyeri"];

/** The 10 counties with the most published rentals (live counts), padded with popular counties at 0. */
export async function rentalCounties(): Promise<CountyCount[]> {
  const rows = (await getJson<{ county: string; count: number }[]>("/api/properties/stats/counties")) ?? [];
  const live = rows.filter((r) => r.county && r.county !== "Unknown" && r.count > 0).sort((a, b) => b.count - a.count || a.county.localeCompare(b.county));
  const out: CountyCount[] = live.slice(0, 10).map((r) => ({ county: r.county, count: r.count }));
  for (const c of POPULAR_COUNTIES) if (out.length < 10 && !out.some((o) => o.county === c)) out.push({ county: c, count: 0 });
  return out;
}

export type Post = { id: string; title: string; href: string; cover: string | null; date: string | null };

/** "Renting advice": the 5 newest published posts. */
export async function latestPosts(): Promise<Post[]> {
  const rows = (await getJson<{ id: string; title: string; slug?: string | null; coverImage?: string | null; publishedAt?: string | null }[]>("/api/blogs/latest?limit=5")) ?? [];
  return (Array.isArray(rows) ? rows : []).slice(0, 5).map((p) => ({ id: p.id, title: p.title, href: `/blog/${p.slug || p.id}`, cover: p.coverImage ?? null, date: p.publishedAt ?? null }));
}

// ---------------------------------------------------------------------------------------------- Stays

type Stay = {
  id: string;
  slug: string;
  title: string;
  stayType: StayType;
  propertyType?: string | null;
  county?: string | null;
  area?: string | null;
  nightlyPriceKes: number;
  photos?: { url: string }[];
  price?: { totalKes: number; forDates: boolean; nights: number };
};

/**
 * "Kinds of stay" that the existing data can tell (W7d): the stay type, and the host's free-text property type
 * for cottages and camps. "By the beach" and "City apartments" need a category field (proposal in §6).
 */
export const STAY_KINDS = ["Entire places", "Private rooms", "Cottages", "Safari and camps"] as const;
function staysKinds(s: Stay): string[] {
  const k: string[] = [];
  if (s.stayType === "ENTIRE_PLACE") k.push("Entire places");
  if (s.stayType === "PRIVATE_ROOM") k.push("Private rooms");
  const p = String(s.propertyType ?? "");
  if (/cottage/i.test(p)) k.push("Cottages");
  if (/camp|tent|safari/i.test(p)) k.push("Safari and camps");
  return k;
}

function stayCard(s: Stay, dated: boolean, q: string): LandingCard {
  return {
    id: s.id,
    href: `/stays/${s.slug}${q}`,
    title: s.title,
    place: placeLine([s.area, s.county]),
    meta: "",
    photo: s.photos?.[0]?.url ?? null,
    badge: STAY_TYPE_LABEL[s.stayType] ?? null,
    priceKes: s.nightlyPriceKes,
    totalKes: dated && s.price?.forDates ? s.price.totalKes : null,
    kinds: staysKinds(s),
  };
}

/** The coming Friday → Sunday in Nairobi (this Friday when today is Friday). */
export function comingWeekend(): { checkIn: string; checkOut: string } {
  const today = todayNairobi();
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 Sunday … 5 Friday
  const checkIn = addDays(today, (5 - dow + 7) % 7);
  return { checkIn, checkOut: addDays(checkIn, 2) };
}

/**
 * "Stays for this weekend": 10 stays free for the coming Friday–Sunday with their totals (the search's own
 * availability and price rules). When none is free those nights, the 10 newest stays with the nightly price only.
 */
export async function weekendStays(): Promise<{ cards: LandingCard[]; dates: { checkIn: string; checkOut: string } | null }> {
  const w = comingWeekend();
  const dated = await getJson<{ items?: Stay[] }>(`/api/stays?perPage=10&checkIn=${w.checkIn}&checkOut=${w.checkOut}`);
  if (dated?.items?.length) return { cards: dated.items.map((s) => stayCard(s, true, `?checkIn=${w.checkIn}&checkOut=${w.checkOut}`)), dates: w };
  const any = await getJson<{ items?: Stay[] }>("/api/stays?perPage=10");
  return { cards: (any?.items ?? []).map((s) => stayCard(s, false, "")), dates: null };
}

export type Destination = { county: string; count: number; photo: string | null };
const DESTINATIONS = ["Nairobi", "Mombasa", "Kwale", "Nakuru", "Kiambu", "Laikipia", "Kilifi", "Narok"];

/** "Where to next": the 5 counties with the most stays (newest stay photo of each), padded at 0 stays. */
export async function stayDestinations(): Promise<Destination[]> {
  const first = await getJson<{ items?: Stay[]; total?: number }>("/api/stays?perPage=50");
  const items = first?.items ?? [];
  const by = new Map<string, Destination>();
  for (const s of items) {
    if (!s.county) continue;
    const d = by.get(s.county) ?? { county: s.county, count: 0, photo: null };
    d.count += 1;
    d.photo ??= s.photos?.[0]?.url ?? null; // the list is newest first after featured
    by.set(s.county, d);
  }
  // More than one page: count each county with the search total.
  if ((first?.total ?? 0) > items.length) {
    await Promise.all(
      [...by.values()].map(async (d) => {
        const t = await getJson<{ total?: number }>(`/api/stays?perPage=1&county=${encodeURIComponent(d.county)}`);
        if (typeof t?.total === "number") d.count = t.total;
      })
    );
  }
  const out = [...by.values()].sort((a, b) => b.count - a.count || a.county.localeCompare(b.county)).slice(0, 5);
  for (const c of DESTINATIONS) if (out.length < 5 && !out.some((o) => o.county === c)) out.push({ county: c, count: 0, photo: null });
  return out;
}

/** "Where" suggestions for the stay search (counties and areas that have stays) and the largest guest count. */
export async function stayPlaces(): Promise<{ places: string[]; maxGuests: number }> {
  const r = await getJson<{ items?: (Stay & { maxGuests?: number })[] }>("/api/stays?perPage=50");
  const set = new Set<string>();
  let maxGuests = 1;
  for (const s of r?.items ?? []) {
    if (s.area) set.add(s.area);
    if (s.county) set.add(s.county);
    if (typeof s.maxGuests === "number") maxGuests = Math.max(maxGuests, s.maxGuests);
  }
  return { places: [...set].sort((a, b) => a.localeCompare(b)), maxGuests };
}
