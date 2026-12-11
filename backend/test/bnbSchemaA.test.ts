// W3-2 (A-49): migration A — stay listings and their SQL-only allocation constraints; BnB permissions.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Permission } from "@prisma/client";
import { resolveEffectivePermissions } from "../src/utils/rbac";
import { prisma, truncateAll } from "./support/db";

beforeEach(async () => {
  await truncateAll();
});
afterAll(async () => {
  await prisma.$disconnect();
});

async function fixture() {
  const host = await prisma.user.create({ data: { name: "H", email: "h@m.cribspot.test", password: "x", role: "LISTER" } });
  const plan = await prisma.subscriptionPlan.create({ data: { name: "B", price: 1, durationInDays: 30, totalListings: 0, featuredListings: 0, scope: "BNB", stayListings: 2 } });
  const sub = await prisma.subscription.create({ data: { userId: host.id, planId: plan.id, expiresAt: new Date(Date.now() + 86_400_000), remainingListings: 0, remainingFeatured: 0, remainingStayListings: 2 } });
  const stay = await prisma.stayListing.create({ data: { hostId: host.id, slug: "s-1", title: "Stay" } });
  const prop = await prisma.property.create({ data: { title: "P", location: "L", description: "d", listerId: host.id } });
  return { host, sub, stay, prop };
}

describe("migration A constraints", () => {
  it("at most one ACTIVE allocation per stay listing and kind; released ones may repeat", async () => {
    const { host, sub, stay } = await fixture();
    const a = { subscriptionId: sub.id, userId: host.id, kind: "STAY_LISTING" as const, stayListingId: stay.id };
    await prisma.allowanceAllocation.create({ data: a });
    await expect(prisma.allowanceAllocation.create({ data: a })).rejects.toThrow(/Unique constraint/);
    await prisma.allowanceAllocation.updateMany({ data: { releasedAt: new Date() } });
    await prisma.allowanceAllocation.create({ data: a });
  });

  it("an allocation never covers a property and a stay at once", async () => {
    const { host, sub, stay, prop } = await fixture();
    await expect(
      prisma.allowanceAllocation.create({ data: { subscriptionId: sub.id, userId: host.id, kind: "STAY_LISTING", stayListingId: stay.id, propertyId: prop.id } })
    ).rejects.toThrow(/AllowanceAllocation_one_target|check constraint/i);
  });

  it("BnB permissions: listers host, admins moderate; renters get none", async () => {
    const lister = await prisma.user.create({ data: { name: "L", email: "l@m.cribspot.test", password: "x", role: "LISTER" } });
    const admin = await prisma.user.create({ data: { name: "A", email: "a@m.cribspot.test", password: "x", role: "ADMIN" } });
    const renter = await prisma.user.create({ data: { name: "R", email: "r@m.cribspot.test", password: "x", role: "RENTER" } });
    const perms = async (id: string) => (await resolveEffectivePermissions(id)).permissions;
    expect(await perms(lister.id)).toEqual(expect.arrayContaining([Permission.MANAGE_OWN_STAYS, Permission.MANAGE_OWN_STAY_RESERVATIONS]));
    expect(await perms(admin.id)).toEqual(expect.arrayContaining([Permission.MODERATE_STAYS, Permission.VIEW_ALL_RESERVATIONS, Permission.RESOLVE_RESERVATION_DISPUTES]));
    expect((await perms(renter.id)).filter((p) => /STAY|RESERVATION/.test(p))).toEqual([]);
  });
});
