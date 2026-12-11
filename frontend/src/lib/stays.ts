import { currentRules, policySentence } from '@/lib/platformRules';
// frontend/src/lib/stays.ts — BnB Stays shapes and labels for the UI (W4-B3). The Wave 3 API is the authority:
// prices, availability, deadlines and visibility always come from it.

export type StayType = 'ENTIRE_PLACE' | 'PRIVATE_ROOM' | 'BUNK_BED' | 'SHARED_SPACE';
export type Policy = 'FLEXIBLE' | 'MODERATE' | 'FIRM';

export const STAY_TYPE_LABEL: Record<StayType, string> = {
  ENTIRE_PLACE: 'Entire place',
  PRIVATE_ROOM: 'Private room',
  BUNK_BED: 'Bunk bed',
  SHARED_SPACE: 'Shared space',
};

export const POLICY_TEXT: Record<Policy, { name: string; text: string }> = {
  // W5b (SC-21): the thresholds are platform settings; the text is built from them when read.
  FLEXIBLE: { name: 'Flexible', get text() { return policySentence(currentRules().bnb.policies.FLEXIBLE); } },
  MODERATE: { name: 'Moderate', get text() { return policySentence(currentRules().bnb.policies.MODERATE); } },
  FIRM: { name: 'Firm', get text() { return policySentence(currentRules().bnb.policies.FIRM); } },
};

export type PublicStay = {
  id: string;
  slug: string;
  title: string;
  description: string;
  stayType: StayType;
  propertyType: string | null;
  bedrooms: number;
  beds: number;
  bathrooms: number;
  maxGuests: number;
  minNights: number;
  maxNights: number | null;
  nightlyPriceKes: number;
  charges: { label: string; kind: 'FEE' | 'DISCOUNT'; amountKes: number }[];
  cancellationPolicy: Policy;
  checkInTime: string;
  checkOutTime: string;
  county: string | null;
  area: string | null;
  approxLat: number | null;
  approxLng: number | null;
  photos: { id: string; url: string; position: number; alt: string | null }[];
  amenities: string[];
  featured: boolean;
  host: { id: string; name: string };
  takingBookings: boolean;
};

export type StayCardItem = PublicStay & { price?: { nights: number; totalKes: number; nightlyPriceKes: number; forDates: boolean } };

export const stayHref = (s: { slug: string }, dates?: { checkIn?: string; checkOut?: string; guests?: string | number }) => {
  const q = new URLSearchParams();
  if (dates?.checkIn) q.set('checkIn', dates.checkIn);
  if (dates?.checkOut) q.set('checkOut', dates.checkOut);
  if (dates?.guests) q.set('guests', String(dates.guests));
  return `/stays/${s.slug}${q.toString() ? `?${q}` : ''}`;
};

/** Today's calendar date in Nairobi (YYYY-MM-DD): stays are booked in Nairobi dates. */
export function todayNairobi(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function addDays(ymd: string, n: number): string {
  return new Date(new Date(`${ymd}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * U-14: the coordinates the server will read from a pasted map link — the same patterns as
 * backend/src/modules/stays/geo.ts parseMapLink (`!3d<lat>!4d<lng>`, `@lat,lng`, `q=`/`query=`/`ll=`/`destination=`).
 * A preview only: the server parses the link again when the section is saved.
 */
export function parseMapLink(link: string): { lat: number; lng: number } | null {
  let text = link;
  try {
    text = decodeURIComponent(link);
  } catch {
    /* keep the raw text */
  }
  const num = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const patterns = [new RegExp(`!3d${num}!4d${num}`), new RegExp(`@${num},\\s*${num}`), new RegExp(`[?&](?:q|query|ll|destination)=${num},\\s*${num}`)];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
    }
  }
  return null;
}
