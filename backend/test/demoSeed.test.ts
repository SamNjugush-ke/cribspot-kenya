import { afterAll, beforeEach, describe, expect, it } from "vitest";
import os from "os";
import path from "path";
import prisma from "../src/utils/prisma";
import { truncateAll } from "./support/db";
import { seedUatAccounts, seedUatBnbPackage, uatEmail } from "../scripts/uat/seedUat";
import { DEMO_RENTALS, DEMO_STAYS, generatedPng, photoPool, removeDemo, seedDemo } from "../scripts/demo/seedDemo";
import { listingQualityProblems } from "../src/modules/properties/listingQuality";

const credentialsFile = path.join(os.tmpdir(), `uat-demo-${process.pid}.json`);

async function setup() {
  await seedUatAccounts({ prisma, credentialsFile, nodeEnv: "development" });
  await seedUatBnbPackage({ prisma, nodeEnv: "development" });
  const lister = await prisma.user.findUniqueOrThrow({ where: { email: uatEmail("LISTER") } });
  const plan = await prisma.subscriptionPlan.create({ data: { name: "Demo rental package", price: 1, durationInDays: 30, totalListings: 10, featuredListings: 2 } });
  await prisma.subscription.create({ data: { userId: lister.id, planId: plan.id, expiresAt: new Date(Date.now() + 30 * 86_400_000), remainingListings: 10, remainingFeatured: 2, isActive: true } });
  for (const name of ["Parking", "Garden", "Balcony", "Swimming Pool", "24/7 Security", "CCTV", "Lift", "Own Compound", "Backup Generator"]) await prisma.amenity.create({ data: { name } });
  return lister;
}

describe("seed:demo (W4 ruling)", () => {
  beforeEach(truncateAll);
  afterAll(() => prisma.$disconnect());

  it("uses only the committed demo illustrations, never other uploads", () => {
    const pool = photoPool();
    expect(pool).toHaveLength(6);
    expect(pool.every((b) => b[0] === 0xff && b[1] === 0xd8)).toBe(true); // JPEG
  });

  it("demo rentals satisfy A-46", () => {
    for (const r of DEMO_RENTALS) expect(listingQualityProblems({ description: r.description, units: r.units, images: [{ url: "/x.png" }] }), r.title).toEqual([]);
  });

  it("publishes 6 rentals and 4 stays through the services (allowances used), is idempotent, and --remove archives them", async () => {
    const lister = await setup();
    const photos = [generatedPng()];
    const first = await seedDemo({ prisma, nodeEnv: "development", photos });
    expect(first).toEqual({ rentals: { created: 6, existing: 0 }, stays: { created: 4, existing: 0 }, paymentMethod: "created" });
    expect(await prisma.property.count({ where: { listerId: lister.id, status: "PUBLISHED" } })).toBe(DEMO_RENTALS.length);
    expect(await prisma.stayListing.count({ where: { hostId: lister.id, status: "PUBLISHED" } })).toBe(DEMO_STAYS.length);
    expect(await prisma.allowanceAllocation.count({ where: { userId: lister.id, kind: "RENTAL_LISTING", releasedAt: null } })).toBe(6);
    expect(await prisma.allowanceAllocation.count({ where: { userId: lister.id, kind: "STAY_LISTING", releasedAt: null } })).toBe(4);
    const subs = await prisma.subscription.findMany({ where: { userId: lister.id }, include: { plan: true } });
    expect(subs.find((s) => s.plan.scope === "MIXED")!.remainingStayListings).toBe(1);
    expect(await prisma.image.count()).toBe(18);
    expect(await prisma.stayPhoto.count()).toBe(12);

    expect(await seedDemo({ prisma, nodeEnv: "development", photos })).toEqual({ rentals: { created: 0, existing: 6 }, stays: { created: 0, existing: 4 }, paymentMethod: "existing" });
    expect(await prisma.property.count()).toBe(6);

    expect(await removeDemo({ prisma, nodeEnv: "development" })).toEqual({ rentals: 6, stays: 4, staysKept: 0, paymentMethods: 1 });
    expect(await prisma.property.count({ where: { status: "PUBLISHED" } })).toBe(0);
    expect(await prisma.stayListing.count({ where: { status: "PUBLISHED" } })).toBe(0);
  });

  it("refuses NODE_ENV=production before touching the database", async () => {
    await expect(seedDemo({ prisma, nodeEnv: "production", photos: [generatedPng()] })).rejects.toThrow("refusing to run with NODE_ENV=production");
    await expect(removeDemo({ prisma, nodeEnv: "production" })).rejects.toThrow("refusing to run with NODE_ENV=production");
    expect(await prisma.property.count()).toBe(0);
  });
});
