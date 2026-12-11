// frontend/src/lib/packages.ts — package (plan) types and wording shared by the public pricing pages, billing
// and the admin plan editor (§16.6, A-32). A package is Rental, BnB or Mixed; each type grants only its own
// allowances. Prices always come from the server (admins set them, A-30).
import { kes, plural } from "@/lib/format";

export type PlanScope = "RENTAL" | "BNB" | "MIXED";
export type PackagePlan = {
  id: string;
  name: string;
  price: number;
  durationInDays: number;
  totalListings: number;
  featuredListings: number;
  scope?: PlanScope | null;
  stayListings?: number | null;
  stayFeatured?: number | null;
  isActive?: boolean;
};

export const SCOPE_LABEL: Record<PlanScope, string> = { RENTAL: "Rental", BNB: "BnB Stays", MIXED: "Mixed" };
export const SCOPE_HINT: Record<PlanScope, string> = {
  RENTAL: "Publish and feature monthly rentals.",
  BNB: "Publish and feature BnB stays.",
  MIXED: "Rentals and BnB stays in one package.",
};

export const scopeOf = (p: Pick<PackagePlan, "scope">): PlanScope => (p.scope === "BNB" || p.scope === "MIXED" ? p.scope : "RENTAL");

const count = (n: number, word: string) => (n >= 100000 ? `Unlimited ${word}s` : plural(n, word));

/** The allowances a package grants, in words, only for its own type. */
export function allowanceLines(p: PackagePlan): string[] {
  const s = scopeOf(p);
  const out: string[] = [];
  if (s !== "BNB") {
    out.push(count(p.totalListings, "rental listing"));
    if (p.featuredListings > 0) out.push(`${count(p.featuredListings, "featured rental")}`);
  }
  if (s !== "RENTAL") {
    out.push(count(p.stayListings ?? 0, "BnB stay listing"));
    if ((p.stayFeatured ?? 0) > 0) out.push(count(p.stayFeatured ?? 0, "featured stay"));
  }
  return out;
}

export const priceLabel = (p: Pick<PackagePlan, "price">) => kes(p.price);
export const durationLabel = (p: Pick<PackagePlan, "durationInDays">) => `for ${plural(p.durationInDays, "day")}`;
