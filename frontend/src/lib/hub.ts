// frontend/src/lib/hub.ts — W7c (A-63): the data behind the hub's three panels, read on the server from the public
// API (revalidated every 5 minutes). Rent and Stay show a REAL listing (featured first, else the newest published);
// when none can be read they fall back to the approved design's example text. Own shows the design's example until
// For Sale exists (FOR_SALE_ENABLED).
import { apiOrigin } from "@/lib/seo";
import { kes, placeLine, bedroomsText } from "@/lib/format";
import { STAY_TYPE_LABEL, type StayType } from "@/lib/stays";
import { FOR_SALE_ENABLED } from "@/lib/services";

export const HUB_REVALIDATE = 300;

/** The white sample card (desktop) and the pill (phone). Display only: the whole panel is the link. */
export type HubSample = {
  name: string; // "2-bedroom apartment" or a real listing's title
  place: string; // "Kilimani, Nairobi"
  price: string; // "KES 65,000 a month"
  priceShort: string; // "KES 65,000/mo" (phone pill)
  tags: [string, string];
  real: boolean;
};

export type HubDoor = {
  id: "rent" | "stay" | "sale";
  href: string;
  title: string;
  line: string; // desktop and tablet description
  lineShort: string; // phone
  cta: string;
  chip: string | null; // "6 rentals listed"; null hides it
  soon: boolean;
  sample: HubSample;
};

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(`${apiOrigin()}${path}`, { next: { revalidate: HUB_REVALIDATE } });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

const count = (n: number | null | undefined, one: string, many: string, suffix: string) =>
  typeof n === "number" ? `${n.toLocaleString("en-KE")} ${n === 1 ? one : many} ${suffix}` : null;

type Rental = {
  title: string;
  area?: string | null;
  county?: string | null;
  location?: string | null;
  units?: { rent: number; bedrooms: number | null; type: string | null; count?: number | null }[];
  amenities?: { amenity?: { name?: string } }[];
};
type RentalPage = { items?: Rental[]; total?: number };

type Stay = { title: string; area?: string | null; county?: string | null; stayType: StayType; maxGuests: number; nightlyPriceKes: number };
type StayPage = { items?: Stay[]; total?: number };

function rentalSample(r: Rental | undefined): HubSample {
  const unit = r?.units?.slice().sort((a, b) => a.rent - b.rent)[0];
  if (!r || !unit) {
    return { name: "2-bedroom apartment", place: "Kilimani, Nairobi", price: "KES 65,000 a month", priceShort: "KES 65,000/mo", tags: ["2 bedrooms", "Parking"], real: false };
  }
  const first = bedroomsText(unit.type, unit.bedrooms) ?? unit.type ?? "Rental";
  const amenity = r.amenities?.map((a) => a.amenity?.name).find(Boolean);
  const second = amenity ?? (unit.type && unit.type !== first ? unit.type : `${r.units?.length ?? 1} unit${(r.units?.length ?? 1) === 1 ? "" : "s"}`);
  return {
    name: r.title,
    place: placeLine([r.area, r.county]) || r.location || "",
    price: `${kes(unit.rent)} a month`,
    priceShort: `${kes(unit.rent)}/mo`,
    tags: [first, second],
    real: true,
  };
}

function staySample(s: Stay | undefined): HubSample {
  if (!s) {
    return { name: "Riverside cottage", place: "Naivasha, Nakuru", price: "KES 7,500 a night", priceShort: "KES 7,500/night", tags: ["Entire place", "Sleeps 4"], real: false };
  }
  return {
    name: s.title,
    place: placeLine([s.area, s.county]),
    price: `${kes(s.nightlyPriceKes)} a night`,
    priceShort: `${kes(s.nightlyPriceKes)}/night`,
    tags: [STAY_TYPE_LABEL[s.stayType] ?? "Stay", `Sleeps ${s.maxGuests}`],
    real: true,
  };
}

export async function hubDoors(): Promise<HubDoor[]> {
  const [featured, newest, stays] = await Promise.all([
    getJson<RentalPage>("/api/properties?status=PUBLISHED&featured=true&limit=1"),
    getJson<RentalPage>("/api/properties?status=PUBLISHED&limit=1"),
    // The stays search lists featured first, then the most recently published.
    getJson<StayPage>("/api/stays?perPage=1"),
  ]);
  const rental = featured?.items?.[0] ?? newest?.items?.[0];
  return [
    {
      id: "rent",
      href: "/rentals",
      title: "Rent",
      line: "Homes for months, from bedsitters to family houses, in all 47 counties.",
      lineShort: "Homes for months, in all 47 counties.",
      cta: "Browse rentals",
      chip: count(newest?.total, "rental", "rentals", "listed"),
      soon: false,
      sample: rentalSample(rental),
    },
    {
      id: "stay",
      href: "/stays",
      title: "Stay",
      line: "Cottages, apartments and rooms for a few nights, with the full price up front.",
      lineShort: "Places for a few nights, full price up front.",
      cta: "Find a stay",
      chip: count(stays?.total, "stay", "stays", "open"),
      soon: false,
      sample: staySample(stays?.items?.[0]),
    },
    {
      id: "sale",
      href: "/sale",
      title: "Own",
      line: "Houses, apartments and plots to buy, from verified sellers.",
      lineShort: "Houses and plots to buy, from verified sellers.",
      cta: "Explore homes for sale",
      chip: null, // FOR_SALE_ENABLED: a count once For Sale has listings
      soon: !FOR_SALE_ENABLED,
      sample: { name: "4-bedroom villa", place: "Karen, Nairobi", price: "KES 48,000,000", priceShort: "KES 48M", tags: ["Title deed", "Half acre"], real: false },
    },
  ];
}
