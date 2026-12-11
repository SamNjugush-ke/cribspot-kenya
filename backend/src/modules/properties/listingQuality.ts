// backend/src/modules/properties/listingQuality.ts — listing data quality (T-058, A-46 as amended
// by the H-027 ruling of 20 Nov 2026). Checked when a listing is published and when a live listing
// is edited; drafts are checked when they are published. Live listings are not touched until edited.
//
// Unit types: every type used in the code belongs to exactly one group (enforced by
// test/listingQuality.test.ts, which also compares this table with frontend/src/lib/listingRules.ts).
// An unknown type is rejected on create, edit and publish.
import { AllowanceError } from "../allowances/allowance.service";
import { currentRules } from "../settings/platformRules";

import { UNIT_TYPE_GROUPS } from "./listingQuality.groups";
export { UNIT_TYPE_GROUPS };

export type UnitTypeGroup = keyof typeof UNIT_TYPE_GROUPS;

// W5b (SC-21): rent range, description minimum, bathrooms allowance and bedroom ranges are platform settings
// (listings.*), read at check time through currentRules().

const byLowerName = new Map<string, { group: UnitTypeGroup; name: string }>();
for (const [group, def] of Object.entries(UNIT_TYPE_GROUPS) as [UnitTypeGroup, (typeof UNIT_TYPE_GROUPS)[UnitTypeGroup]][]) {
  for (const name of def.types) byLowerName.set(name.toLowerCase(), { group, name });
}

/** Every known unit type, in table order. */
export const UNIT_TYPES: string[] = Object.values(UNIT_TYPE_GROUPS).flatMap((g) => [...g.types]);

/** The group of a unit type (case and surrounding spaces ignored), or null for an unknown type. */
export function unitTypeGroup(type: unknown): UnitTypeGroup | null {
  if (typeof type !== "string") return null;
  return byLowerName.get(type.trim().toLowerCase())?.group ?? null;
}

export type QualityProblem = {
  /** "description", "images", or a unit field: "type", "bedrooms", "bathrooms", "rent". */
  field: string;
  /** Index into `units` for unit fields. */
  unit?: number;
  code: string;
  message: string;
};

type UnitLike = { type?: unknown; bedrooms?: unknown; bathrooms?: unknown; rent?: unknown };

const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

/** Unknown unit types only (used for drafts, which may still be incomplete). */
export function unitTypeProblems(units: UnitLike[] | undefined): QualityProblem[] {
  const out: QualityProblem[] = [];
  (units ?? []).forEach((u, i) => {
    if (unitTypeGroup(u?.type) === null) {
      out.push({ field: "type", unit: i, code: "UNKNOWN_UNIT_TYPE", message: `Choose a unit type from the list (${UNIT_TYPES.join(", ")}).` });
    }
  });
  return out;
}

/** The A-46 rules for one unit. */
export function unitProblems(u: UnitLike, i: number): QualityProblem[] {
  const out: QualityProblem[] = [];
  const group = unitTypeGroup(u?.type);
  const bedrooms = Number(u?.bedrooms);
  const bathrooms = Number(u?.bathrooms);
  const rent = Number(u?.rent);

  if (group === null) {
    out.push({ field: "type", unit: i, code: "UNKNOWN_UNIT_TYPE", message: `Choose a unit type from the list (${UNIT_TYPES.join(", ")}).` });
  } else {
    const { min: bedroomsMin, max: bedroomsMax } = currentRules().listings.bedrooms[group];
    if (!Number.isInteger(bedrooms) || bedrooms < bedroomsMin || bedrooms > bedroomsMax) {
      const range = bedroomsMin === bedroomsMax ? `${bedroomsMin}` : `${bedroomsMin} to ${bedroomsMax}`;
      const name = byLowerName.get(String(u.type).trim().toLowerCase())!.name;
      out.push({ field: "bedrooms", unit: i, code: "BEDROOMS_INCONSISTENT", message: `${name}: bedrooms must be ${range}.` });
    }
  }
  const { bathroomsAboveBedrooms: BATHROOMS_ABOVE_BEDROOMS, rentMinKes: RENT_MIN_KES, rentMaxKes: RENT_MAX_KES } = currentRules().listings;
  const bedroomsForBaths = Number.isInteger(bedrooms) && bedrooms >= 0 ? bedrooms : 0;
  const bathMax = bedroomsForBaths + BATHROOMS_ABOVE_BEDROOMS;
  if (!Number.isInteger(bathrooms) || bathrooms < 0 || bathrooms > bathMax) {
    out.push({ field: "bathrooms", unit: i, code: "BATHROOMS_OUT_OF_RANGE", message: `Bathrooms must be between 0 and ${bathMax} (the number of bedrooms plus ${BATHROOMS_ABOVE_BEDROOMS}).` });
  }
  if (!Number.isInteger(rent) || rent < RENT_MIN_KES || rent > RENT_MAX_KES) {
    out.push({ field: "rent", unit: i, code: "RENT_OUT_OF_RANGE", message: `Monthly rent must be between ${kes(RENT_MIN_KES)} and ${kes(RENT_MAX_KES)}.` });
  }
  return out;
}

/** Every A-46 rule for a listing about to be (or staying) live. */
export function listingQualityProblems(input: { description?: unknown; units?: UnitLike[]; images?: { url?: unknown }[] }): QualityProblem[] {
  const out: QualityProblem[] = [];
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const DESCRIPTION_MIN_CHARS = currentRules().listings.descriptionMinChars;
  if (description.length < DESCRIPTION_MIN_CHARS) {
    out.push({ field: "description", code: "DESCRIPTION_TOO_SHORT", message: `Write a description of at least ${DESCRIPTION_MIN_CHARS} characters.` });
  }
  const photos = (input.images ?? []).filter((img) => typeof img?.url === "string" && img.url.trim());
  if (!photos.length) out.push({ field: "images", code: "PHOTO_REQUIRED", message: "Add at least one photo." });
  (input.units ?? []).forEach((u, i) => out.push(...unitProblems(u, i)));
  return out;
}

/** The 400 body for rule failures (legacy `{ message, code }` shape plus the problems). */
export function qualityErrorBody(problems: QualityProblem[]) {
  return {
    message: problems.length === 1 ? problems[0].message : `Please fix ${problems.length} things before saving: ${problems.map((p) => p.message).join(" ")}`,
    code: "LISTING_QUALITY",
    problems,
  };
}

export class ListingQualityError extends Error {
  constructor(public problems: QualityProblem[]) {
    super(qualityErrorBody(problems).message);
  }
}

const normStr = (v: unknown): string => (typeof v === "string" ? v.trim() : String(v ?? "").trim());

/* Completeness and quality checks for publishing (owner paths since T-058; admin paths since W3-0b). */
type PublishValidationResult = {
  ok: boolean;
  missing: string[];
  message?: string;
};

export function validatePropertyForPublish(input: {
  title?: unknown;
  location?: unknown;
  description?: unknown;
  county?: unknown;
  constituency?: unknown;
  ward?: unknown;
  units?: { type?: unknown; bedrooms?: unknown; bathrooms?: unknown; rent?: unknown; available?: unknown }[];
  images?: { url?: unknown }[];
}): PublishValidationResult {
  const missing: string[] = [];

  if (!normStr(input.title)) missing.push("title");
  if (!normStr(input.location)) missing.push("location");
  if (!normStr(input.description)) missing.push("description");
  if (!normStr(input.county)) missing.push("county");
  if (!normStr(input.constituency)) missing.push("constituency");
  if (!normStr(input.ward)) missing.push("ward");

  const units = Array.isArray(input.units) ? input.units : [];
  if (!units.length) {
    missing.push("unit details");
  } else {
    // Bedrooms, bathrooms, rent and unit type are the A-46 rules (listingQuality.ts, T-058).
    const invalidUnit = units.some((u) => !normStr(u?.type) || !(Number(u?.available) >= 1));
    if (invalidUnit) missing.push("complete unit details");
  }

  const images = Array.isArray(input.images) ? input.images.filter((img) => normStr(img?.url)) : [];
  if (!images.length) missing.push("at least one image");

  if (missing.length) {
    return {
      ok: false,
      missing,
      message: `This listing is incomplete for publishing. Missing: ${missing.join(", ")}.`,
    };
  }

  return { ok: true, missing: [] };
}

/** Publish checks: completeness first, then the A-46 quality rules (T-058). Throws. */
export function assertPublishable(p: Parameters<typeof validatePropertyForPublish>[0]) {
  const validation = validatePropertyForPublish(p);
  if (!validation.ok) {
    throw Object.assign(new AllowanceError("INCOMPLETE_LISTING", 400, validation.message || "Listing is incomplete for publish"), { missing: validation.missing });
  }
  const problems = listingQualityProblems(p);
  if (problems.length) throw new ListingQualityError(problems);
}


/* ------------------------------ CF-3 (A-54): lister phone ------------------------------ */

export const PHONE_REQUIRED_PROBLEM: QualityProblem = { field: "phone", code: "PHONE_REQUIRED", message: "Add a phone number to your profile before publishing." };

type UserReader = { user: { findUnique(args: { where: { id: string }; select: { phone: true } }): Promise<{ phone: string | null } | null> } };

/** A-54: a lister (or host) publishes only with a phone on their profile, so visitors can reveal it. */
export async function listerHasPhone(db: UserReader, userId: string): Promise<boolean> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { phone: true } });
  return !!u?.phone?.trim();
}

export async function assertListerHasPhone(db: UserReader, userId: string) {
  if (!(await listerHasPhone(db, userId))) throw new ListingQualityError([PHONE_REQUIRED_PROBLEM]);
}
