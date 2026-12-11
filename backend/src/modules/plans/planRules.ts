// §16.6 Q-1 / Q-12 (A-32, H-034): package types and their allowances.
// RENTAL: rental listings ≥ 1, BnB allowances 0.  BNB: BnB listings ≥ 1, rental allowances 0.
// MIXED: both listing allowances ≥ 1.  For each type, featured ≤ listings.
// The type of a package cannot change once any subscription uses it.
import type { PlanScope } from "@prisma/client";

export type PlanAllowances = {
  scope: PlanScope;
  totalListings: number;
  featuredListings: number;
  stayListings: number;
  stayFeatured: number;
};

/** Returns the first broken rule as a plain end-user message, or null. */
export function planRuleProblem(p: PlanAllowances): string | null {
  const rental = p.scope === "RENTAL" || p.scope === "MIXED";
  const stay = p.scope === "BNB" || p.scope === "MIXED";
  if (rental && p.totalListings < 1) return "A rental or mixed package needs at least 1 rental listing.";
  if (stay && p.stayListings < 1) return "A BnB or mixed package needs at least 1 BnB listing.";
  if (!rental && (p.totalListings !== 0 || p.featuredListings !== 0)) return "A BnB package cannot include rental allowances.";
  if (!stay && (p.stayListings !== 0 || p.stayFeatured !== 0)) return "A rental package cannot include BnB allowances.";
  if (p.featuredListings > p.totalListings) return "Rental featured listings cannot exceed rental listings.";
  if (p.stayFeatured > p.stayListings) return "BnB featured listings cannot exceed BnB listings.";
  return null;
}
