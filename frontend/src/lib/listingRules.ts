import { currentRules } from '@/lib/platformRules';
// frontend/src/lib/listingRules.ts — the listing rules (A-46, T-058) for showing problems next to the
// fields before saving. The server (backend/src/modules/properties/listingQuality.ts) is the
// enforcer; this copy only gives earlier, clearer messages. The table between the markers must equal
// the server's (checked by backend/test/listingQuality.test.ts).

/* UNIT_TYPE_GROUPS:BEGIN */
export const UNIT_TYPE_GROUPS = {
  "RESIDENTIAL": { "bedroomsMin": 1, "bedroomsMax": 10, "types": ["Apartment", "Bungalow", "Townhouse", "Mansion"] },
  "SINGLE_ROOM": { "bedroomsMin": 0, "bedroomsMax": 1, "types": ["Bedsitter", "Studio", "Studio/Bedsitter", "Hostel"] },
  "COMMERCIAL": { "bedroomsMin": 0, "bedroomsMax": 0, "types": ["Shop", "Office", "Warehouse"] }
} as const;
/* UNIT_TYPE_GROUPS:END */

export type UnitTypeGroup = keyof typeof UNIT_TYPE_GROUPS;

// W5b (SC-21): rent range, description minimum, bathrooms allowance and bedroom ranges are platform settings
// (GET /api/settings/public, lib/platformRules.ts); the table above keeps the unit types and the default ranges.
const L = () => currentRules().listings;

/** Unit types a lister can choose ("Studio/Bedsitter" is a search filter value, not offered here). */
export const UNIT_TYPE_OPTIONS: string[] = ["Apartment", "Bedsitter", "Studio", "Bungalow", "Townhouse", "Mansion", "Hostel", "Shop", "Office", "Warehouse"];

export function unitTypeGroup(type: unknown): UnitTypeGroup | null {
  if (typeof type !== "string") return null;
  const t = type.trim().toLowerCase();
  for (const [group, def] of Object.entries(UNIT_TYPE_GROUPS) as [UnitTypeGroup, (typeof UNIT_TYPE_GROUPS)[UnitTypeGroup]][]) {
    if ((def.types as readonly string[]).some((name) => name.toLowerCase() === t)) return group;
  }
  return null;
}

/** A sensible bedroom count when the unit type changes (keeps the current one when it fits). */
export function bedroomsForType(type: string, current: number): number {
  const group = unitTypeGroup(type);
  if (!group) return current;
  const { min: bedroomsMin, max: bedroomsMax } = L().bedrooms[group];
  if (Number.isInteger(current) && current >= bedroomsMin && current <= bedroomsMax) return current;
  return group === "RESIDENTIAL" ? 1 : bedroomsMin === bedroomsMax ? bedroomsMin : Math.min(Math.max(current || 0, bedroomsMin), bedroomsMax);
}

export type UnitFieldErrors = Partial<Record<"type" | "bedrooms" | "bathrooms" | "rent", string>>;

const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

/** Problems with one unit, keyed by field, in the same words as the server. */
export function unitErrors(u: { type?: unknown; bedrooms?: unknown; bathrooms?: unknown; rent?: unknown }): UnitFieldErrors {
  const out: UnitFieldErrors = {};
  const group = unitTypeGroup(u.type);
  const bedrooms = Number(u.bedrooms);
  const bathrooms = Number(u.bathrooms);
  const rent = Number(u.rent);
  if (!group) {
    out.type = "Choose a unit type from the list.";
  } else {
    const { min: bedroomsMin, max: bedroomsMax } = L().bedrooms[group];
    if (!Number.isInteger(bedrooms) || bedrooms < bedroomsMin || bedrooms > bedroomsMax) {
      const range = bedroomsMin === bedroomsMax ? `${bedroomsMin}` : `${bedroomsMin} to ${bedroomsMax}`;
      out.bedrooms = `${String(u.type).trim()}: bedrooms must be ${range}.`;
    }
  }
  const { bathroomsAboveBedrooms: BATHROOMS_ABOVE_BEDROOMS, rentMinKes: RENT_MIN_KES, rentMaxKes: RENT_MAX_KES } = L();
  const bathMax = (Number.isInteger(bedrooms) && bedrooms >= 0 ? bedrooms : 0) + BATHROOMS_ABOVE_BEDROOMS;
  if (!Number.isInteger(bathrooms) || bathrooms < 0 || bathrooms > bathMax) {
    out.bathrooms = `Bathrooms must be between 0 and ${bathMax} (the number of bedrooms plus ${BATHROOMS_ABOVE_BEDROOMS}).`;
  }
  if (!Number.isInteger(rent) || rent < RENT_MIN_KES || rent > RENT_MAX_KES) {
    out.rent = `Monthly rent must be between ${kes(RENT_MIN_KES)} and ${kes(RENT_MAX_KES)}.`;
  }
  return out;
}

export function descriptionError(description: string): string | null {
  const min = L().descriptionMinChars;
  return description.trim().length < min ? `Write a description of at least ${min} characters.` : null;
}

/** "Monthly rent, KES 1,000 to KES 1,000,000." — from the settings. */
export function rentRangeText(): string {
  return `${kes(L().rentMinKes)} to ${kes(L().rentMaxKes)}`;
}
/** "At least 30 characters." — from the settings. */
export function descriptionHint(): string {
  return `At least ${L().descriptionMinChars} characters.`;
}

/** Server rule failures (`code: "LISTING_QUALITY"`) as per-field messages: `unit:0:rent`, `description`, `images`. */
export function serverProblems(body: unknown): Record<string, string> | null {
  const b = body as { code?: string; problems?: { field: string; unit?: number; message: string }[] } | null;
  if (!b || b.code !== "LISTING_QUALITY" || !Array.isArray(b.problems)) return null;
  const out: Record<string, string> = {};
  for (const p of b.problems) out[p.unit === undefined ? p.field : `unit:${p.unit}:${p.field}`] = p.message;
  return out;
}
