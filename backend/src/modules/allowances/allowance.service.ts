// backend/src/modules/allowances/allowance.service.ts — packages, allowances and the allocation
// ledger for rentals (T-035, CLAUDE.md §16.6 Q-1 … Q-12, A-29 … A-32).
//
//  - Publishing uses one listing allowance, featuring one featured allowance, each from the
//    soonest-expiring active package that has one left and whose type covers rentals (RENTAL or
//    MIXED, Q-2/Q-4/Q-5). The packages are locked (FOR UPDATE) and the decrement is conditional,
//    so two simultaneous publishes can never share the last allowance.
//  - Every use is an AllowanceAllocation row (which package covers which listing). Unpublishing
//    or unfeaturing RELEASES the allocation and never returns the allowance (Q-6, A-31).
//  - Unpublishing a featured listing also ends the feature (Q-8). Edits never use allowances.
import { AllowanceKind, AllowanceReleaseReason, ListingStatus, PlanScope, Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";

type Tx = Prisma.TransactionClient;

export class AllowanceError extends Error {
  missing?: string[];
  constructor(
    public readonly code: string,
    public readonly httpStatus: number,
    message: string
  ) {
    super(message);
    this.name = "AllowanceError";
  }
}

const RENTAL_SCOPES: PlanScope[] = [PlanScope.RENTAL, PlanScope.MIXED];
/** A-49 (Q-2): BnB allowances come only from BNB or MIXED packages. */
const STAY_SCOPES: PlanScope[] = [PlanScope.BNB, PlanScope.MIXED];
export const isStayKind = (k: AllowanceKind) => k === AllowanceKind.STAY_LISTING || k === AllowanceKind.STAY_FEATURED;

const COLUMN: Record<AllowanceKind, "remainingListings" | "remainingFeatured" | "remainingStayListings" | "remainingStayFeatured"> = {
  RENTAL_LISTING: "remainingListings",
  RENTAL_FEATURED: "remainingFeatured",
  STAY_LISTING: "remainingStayListings",
  STAY_FEATURED: "remainingStayFeatured",
};

const SHORTAGE: Record<AllowanceKind, { code: string; message: string }> = {
  RENTAL_LISTING: { code: "INSUFFICIENT_RENTAL_LISTING_ALLOWANCE", message: "No rental listing allowance left. Buy or extend a package to publish." },
  RENTAL_FEATURED: { code: "INSUFFICIENT_RENTAL_FEATURED_ALLOWANCE", message: "No featured allowance left. Buy or extend a package to feature this listing." },
  STAY_LISTING: { code: "INSUFFICIENT_STAY_LISTING_ALLOWANCE", message: "No BnB listing allowance left. Buy or extend a BnB package to publish." },
  STAY_FEATURED: { code: "INSUFFICIENT_STAY_FEATURED_ALLOWANCE", message: "No BnB featured allowance left. Buy or extend a BnB package to feature this stay." },
};

/** Locks the user's active packages, soonest-expiring first, for the rest of the transaction. */
async function lockActivePackages(tx: Tx, userId: string) {
  return tx.$queryRaw<{ id: string }[]>`
    SELECT s."id" FROM "Subscription" s
    WHERE s."userId" = ${userId} AND s."isActive" = true AND s."expiresAt" > now()
    ORDER BY s."expiresAt" ASC, s."id" ASC
    FOR UPDATE`;
}

/**
 * Uses one allowance of `kind` for the listing: conditional decrement on the soonest-expiring
 * compatible package, plus the allocation row. Throws AllowanceError(409) when none is left.
 * `listingId` is a Property id for RENTAL_* kinds and a StayListing id for STAY_* kinds (A-49).
 */
export async function allocate(tx: Tx, userId: string, listingId: string, kind: AllowanceKind) {
  const locked = await lockActivePackages(tx, userId);
  if (locked.length) {
    const subs = await tx.subscription.findMany({
      where: { id: { in: locked.map((l) => l.id) }, plan: { scope: { in: isStayKind(kind) ? STAY_SCOPES : RENTAL_SCOPES } } },
      orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    const column = COLUMN[kind];
    for (const s of subs) {
      const { count } = await tx.subscription.updateMany({
        where: { id: s.id, [column]: { gt: 0 } },
        data: { [column]: { decrement: 1 } },
      });
      if (count === 1) {
        const target = isStayKind(kind) ? { stayListingId: listingId } : { propertyId: listingId };
        return tx.allowanceAllocation.create({ data: { subscriptionId: s.id, userId, kind, ...target } });
      }
    }
  }
  const shortage = SHORTAGE[kind];
  throw new AllowanceError(shortage.code, 409, shortage.message);
}

/** Releases the active allocation(s) of a listing (no allowance is returned). */
export async function release(tx: Tx, propertyId: string, kinds: AllowanceKind[], reason: AllowanceReleaseReason) {
  return tx.allowanceAllocation.updateMany({
    where: { propertyId, kind: { in: kinds }, releasedAt: null },
    data: { releasedAt: new Date(), releaseReason: reason },
  });
}

/** Releases the active BnB allocation(s) of a stay listing (no allowance is returned, Q-6). */
export async function releaseStay(tx: Tx, stayListingId: string, kinds: AllowanceKind[], reason: AllowanceReleaseReason) {
  return tx.allowanceAllocation.updateMany({
    where: { stayListingId, kind: { in: kinds }, releasedAt: null },
    data: { releasedAt: new Date(), releaseReason: reason },
  });
}

/** Locks a listing row for the rest of the transaction and returns it (an archived listing counts as gone, D-36). */
async function lockListing(tx: Tx, propertyId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Property" WHERE "id" = ${propertyId} FOR UPDATE`;
  const p = await tx.property.findUnique({ where: { id: propertyId }, include: { units: true, images: true } });
  return p && p.status !== ListingStatus.ARCHIVED ? p : null;
}

/**
 * D-36 (T-049): archive instead of delete. Releases the listing's allocations (reason ARCHIVED; no
 * allowance is returned), ends its feature and hides it from the public and the owner. Rows, photos,
 * favourites and conversations are kept. `userId` null = admin.
 */
export async function archiveInTx(tx: Tx, userId: string | null, propertyId: string) {
  const p = await lockListing(tx, propertyId);
  if (!p) throw new AllowanceError("LISTING_NOT_FOUND", 404, "Property not found");
  if (userId && p.listerId !== userId) throw new AllowanceError("NOT_YOUR_LISTING", 403, "Not your listing");
  await release(tx, p.id, [AllowanceKind.RENTAL_LISTING, AllowanceKind.RENTAL_FEATURED], AllowanceReleaseReason.ARCHIVED);
  return tx.property.update({
    where: { id: p.id },
    data: { status: ListingStatus.ARCHIVED, archivedAt: new Date(), featured: false, consumedSlot: false },
    select: { id: true, title: true, status: true, archivedAt: true },
  });
}

/** Publish: one listing allowance (Q-4). Already published → unchanged, nothing used. */
export async function publishInTx(tx: Tx, userId: string, propertyId: string, assertOk?: (p: NonNullable<Awaited<ReturnType<typeof lockListing>>>) => void) {
  const p = await lockListing(tx, propertyId);
  if (!p) throw new AllowanceError("LISTING_NOT_FOUND", 404, "Property not found");
  if (p.listerId !== userId) throw new AllowanceError("NOT_YOUR_LISTING", 403, "Not your listing");
  assertOk?.(p);
  if (p.status === ListingStatus.PUBLISHED) return { property: p, allocated: false };
  await allocate(tx, userId, p.id, AllowanceKind.RENTAL_LISTING);
  const property = await tx.property.update({
    where: { id: p.id },
    data: { status: ListingStatus.PUBLISHED, publishedAt: new Date(), consumedSlot: true, featured: false },
    include: { units: true, images: true },
  });
  return { property, allocated: true };
}

/** Unpublish (or back to draft): releases the listing and featured allocations; nothing returned (Q-6, Q-8). */
export async function unpublishInTx(tx: Tx, userId: string | null, propertyId: string, to: ListingStatus, reason: AllowanceReleaseReason = AllowanceReleaseReason.UNPUBLISHED) {
  const p = await lockListing(tx, propertyId);
  if (!p) throw new AllowanceError("LISTING_NOT_FOUND", 404, "Property not found");
  if (userId && p.listerId !== userId) throw new AllowanceError("NOT_YOUR_LISTING", 403, "Not your listing");
  if (p.status === to) throw new AllowanceError("NO_CHANGE", 400, "No change in status");
  await release(tx, p.id, [AllowanceKind.RENTAL_LISTING], reason);
  await release(tx, p.id, [AllowanceKind.RENTAL_FEATURED], reason === AllowanceReleaseReason.UNPUBLISHED ? AllowanceReleaseReason.UNFEATURED : reason);
  return tx.property.update({
    where: { id: p.id },
    data: { status: to, featured: false, consumedSlot: false },
    include: { units: true, images: true },
  });
}

/** Feature a published listing: one featured allowance (Q-5). */
export async function featureInTx(tx: Tx, userId: string, propertyId: string) {
  const p = await lockListing(tx, propertyId);
  if (!p) throw new AllowanceError("LISTING_NOT_FOUND", 404, "Property not found");
  if (p.listerId !== userId) throw new AllowanceError("NOT_YOUR_LISTING", 403, "Not your listing");
  if (p.status !== ListingStatus.PUBLISHED) throw new AllowanceError("NOT_PUBLISHED", 400, "Publish the listing before featuring it.");
  if (p.featured) return p;
  await allocate(tx, userId, p.id, AllowanceKind.RENTAL_FEATURED);
  return tx.property.update({ where: { id: p.id }, data: { featured: true }, include: { units: true, images: true } });
}

/** Unfeature: releases the featured allocation; the allowance is not returned (Q-6). */
export async function unfeatureInTx(tx: Tx, userId: string, propertyId: string) {
  const p = await lockListing(tx, propertyId);
  if (!p) throw new AllowanceError("LISTING_NOT_FOUND", 404, "Property not found");
  if (p.listerId !== userId) throw new AllowanceError("NOT_YOUR_LISTING", 403, "Not your listing");
  if (!p.featured) return p;
  await release(tx, p.id, [AllowanceKind.RENTAL_FEATURED], AllowanceReleaseReason.UNFEATURED);
  return tx.property.update({ where: { id: p.id }, data: { featured: false }, include: { units: true, images: true } });
}

/* ------------------------------ Read model ------------------------------ */

const KIND_LABEL: Record<AllowanceKind, "listings" | "featured" | "stayListings" | "stayFeatured"> = {
  RENTAL_LISTING: "listings",
  RENTAL_FEATURED: "featured",
  STAY_LISTING: "stayListings",
  STAY_FEATURED: "stayFeatured",
};

/**
 * GET /api/me/allowances: per active package and in total, per allowance kind: remaining,
 * inUse (listings it currently covers) and used (allowances consumed under the ledger, active or
 * released). granted = remaining + used.
 */
export async function allowancesFor(userId: string) {
  const subs = await prisma.subscription.findMany({
    where: { userId, isActive: true, expiresAt: { gt: new Date() } },
    orderBy: { expiresAt: "asc" },
    include: { plan: { select: { id: true, name: true, scope: true } }, allocations: { include: { property: { select: { id: true, title: true } } } } },
  });
  const zero = () => ({ remaining: 0, inUse: 0, used: 0, granted: 0 });
  const totals = { listings: zero(), featured: zero(), stayListings: zero(), stayFeatured: zero() };
  const packages = subs.map((s) => {
    const by = { listings: zero(), featured: zero(), stayListings: zero(), stayFeatured: zero() };
    by.listings.remaining = s.remainingListings;
    by.featured.remaining = s.remainingFeatured;
    by.stayListings.remaining = s.remainingStayListings;
    by.stayFeatured.remaining = s.remainingStayFeatured;
    for (const a of s.allocations) {
      const k = KIND_LABEL[a.kind];
      by[k].used += 1;
      if (!a.releasedAt) by[k].inUse += 1;
    }
    for (const k of Object.keys(by) as (keyof typeof by)[]) {
      by[k].granted = by[k].remaining + by[k].used;
      totals[k].remaining += by[k].remaining;
      totals[k].inUse += by[k].inUse;
      totals[k].used += by[k].used;
      totals[k].granted += by[k].granted;
    }
    return {
      subscriptionId: s.id,
      plan: s.plan,
      startedAt: s.startedAt,
      expiresAt: s.expiresAt,
      allowances: by,
      listings: s.allocations
        .filter((a) => !a.releasedAt && a.property)
        .map((a) => ({ propertyId: a.property!.id, title: a.property!.title, kind: a.kind })),
    };
  });
  return { packages, totals };
}

/* ------------------------------- Backfill ------------------------------- */

/**
 * Idempotent backfill (§16.6): every PUBLISHED listing (and every featured one) whose lister has an
 * active compatible package gets an active allocation on the soonest-expiring one, WITHOUT
 * decrementing remainders (they were consumed before the ledger existed). publishedAt is filled
 * from createdAt where missing. Listings whose lister has no active package are left for the
 * expiry job (A-29). Returns counts only.
 */
export async function backfillAllocations() {
  const now = new Date();
  const counts = { publishedAtFilled: 0, listingAllocations: 0, featuredAllocations: 0, alreadyCovered: 0, noActivePackage: 0 };
  const fill = await prisma.$executeRaw`UPDATE "Property" SET "publishedAt" = "createdAt" WHERE "status" = 'PUBLISHED' AND "publishedAt" IS NULL`;
  counts.publishedAtFilled = Number(fill);
  const published = await prisma.property.findMany({ where: { status: ListingStatus.PUBLISHED }, select: { id: true, listerId: true, featured: true } });
  for (const p of published) {
    const sub = await prisma.subscription.findFirst({
      where: { userId: p.listerId, isActive: true, expiresAt: { gt: now }, plan: { scope: { in: RENTAL_SCOPES } } },
      orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    if (!sub) {
      counts.noActivePackage += 1;
      continue;
    }
    const kinds: AllowanceKind[] = [AllowanceKind.RENTAL_LISTING, ...(p.featured ? [AllowanceKind.RENTAL_FEATURED] : [])];
    for (const kind of kinds) {
      const active = await prisma.allowanceAllocation.findFirst({ where: { propertyId: p.id, kind, releasedAt: null }, select: { id: true } });
      if (active) {
        counts.alreadyCovered += 1;
        continue;
      }
      await prisma.allowanceAllocation.create({ data: { subscriptionId: sub.id, userId: p.listerId, propertyId: p.id, kind } });
      if (kind === AllowanceKind.RENTAL_LISTING) counts.listingAllocations += 1;
      else counts.featuredAllocations += 1;
    }
  }
  return counts;
}
