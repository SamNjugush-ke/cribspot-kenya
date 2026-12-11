// T-040 (§16.6 Q-7, Q-8, Q-10, A-29): each package expires on its own.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma, truncateAll } from "./support/db";
import { featureInTx, publishInTx } from "../src/modules/allowances/allowance.service";
import { expirePackages } from "../src/modules/allowances/expiry.service";

let listerId: string;

async function pkg(listings: number, featured = 0, days = 30) {
  const plan = await prisma.subscriptionPlan.create({ data: { name: `P${Math.random()}`, price: 1, durationInDays: 30, totalListings: Math.max(1, listings), featuredListings: featured } });
  return prisma.subscription.create({
    data: { userId: listerId, planId: plan.id, startedAt: new Date(), expiresAt: new Date(Date.now() + days * 86_400_000), remainingListings: listings, remainingFeatured: featured, isActive: true },
  });
}
let n = 0;
async function published(title: string) {
  const p = await prisma.property.create({ data: { title, location: "L", description: "D", listerId } });
  await prisma.$transaction((tx) => publishInTx(tx, listerId, p.id));
  // distinct, increasing publish times (oldest first)
  await prisma.property.update({ where: { id: p.id }, data: { publishedAt: new Date(Date.UTC(2026, 0, 1, 0, n++)) } });
  return p;
}
const statusOf = async (title: string) => (await prisma.property.findFirstOrThrow({ where: { title } })).status;
const expire = (subId: string) => prisma.subscription.update({ where: { id: subId }, data: { expiresAt: new Date(Date.now() - 60_000) } });

beforeEach(async () => {
  await truncateAll();
  n = 0;
  const u = await prisma.user.create({ data: { name: "L", email: "l@exp.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER" } });
  listerId = u.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Q-7", () => {
  it("the owner's example: A(2) covers 1 and 2, B(3) covers 3, 4, 5; A expires → 1 and 2 unpublished, 3–5 stay", async () => {
    const A = await pkg(2, 0, 10);
    const B = await pkg(3, 0, 60);
    for (const t of ["L1", "L2", "L3", "L4", "L5"]) await published(t);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: A.id } })).remainingListings).toBe(0);
    await expire(A.id);
    const r = await expirePackages();
    expect(r).toMatchObject({ packagesExpired: 1, moved: 0, unpublished: 2 });
    expect([await statusOf("L1"), await statusOf("L2")]).toEqual(["UNPUBLISHED", "UNPUBLISHED"]);
    expect([await statusOf("L3"), await statusOf("L4"), await statusOf("L5")]).toEqual(["PUBLISHED", "PUBLISHED", "PUBLISHED"]);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: B.id } })).remainingListings).toBe(0);
    expect(await prisma.allowanceAllocation.count({ where: { subscriptionId: A.id, releaseReason: "EXPIRED" } })).toBe(2);
  });

  it("moves to spare allowance first: A(2) covers 1, 2; B has 2 spare → both move, nothing unpublished", async () => {
    const A = await pkg(2, 0, 10);
    const B = await pkg(3, 0, 60);
    await published("L1");
    await published("L2");
    await published("L3");
    await expire(A.id);
    expect(await expirePackages()).toMatchObject({ moved: 2, unpublished: 0 });
    expect(await prisma.property.count({ where: { status: "PUBLISHED" } })).toBe(3);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: B.id } })).remainingListings).toBe(0);
    expect(await prisma.allowanceAllocation.count({ where: { subscriptionId: B.id, releasedAt: null } })).toBe(3);
  });

  it("with only one spare, the most recently published moves and the oldest is unpublished", async () => {
    const A = await pkg(2, 0, 10);
    await pkg(2, 0, 60);
    await published("Old");
    await published("New");
    await published("Third");
    await expire(A.id);
    await expirePackages();
    expect(await statusOf("Old")).toBe("UNPUBLISHED");
    expect(await statusOf("New")).toBe("PUBLISHED");
    expect(await statusOf("Third")).toBe("PUBLISHED");
  });

  it("a feature that cannot move ends, the listing stays published (Q-8); drafts are never touched", async () => {
    const A = await pkg(1, 1, 10);
    await pkg(1, 0, 60);
    const p = await published("Featured one");
    await prisma.$transaction((tx) => featureInTx(tx, listerId, p.id));
    await prisma.property.create({ data: { title: "Draft", location: "L", description: "D", listerId } });
    await expire(A.id);
    expect(await expirePackages()).toMatchObject({ moved: 1, unfeatured: 1, unpublished: 0 });
    const after = await prisma.property.findUniqueOrThrow({ where: { id: p.id } });
    expect([after.status, after.featured]).toEqual(["PUBLISHED", false]);
    expect(await statusOf("Draft")).toBe("DRAFT");
  });
});

describe("Q-10, idempotency and A-29", () => {
  it("one notification per lister per run; a second run changes nothing", async () => {
    const A = await pkg(2, 0, 10);
    await published("L1");
    await published("L2");
    await expire(A.id);
    expect((await expirePackages()).listersNotified).toBe(1);
    const second = await expirePackages();
    expect(second).toMatchObject({ packagesExpired: 0, unpublished: 0, listersNotified: 0 });
    const notes = await prisma.notification.findMany({ where: { userId: listerId } });
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toContain("L1");
    expect(notes[0].body).toContain("L2");
  });

  it("published listings without any allowance are unpublished once the lister has no active package", async () => {
    await prisma.property.create({ data: { title: "Legacy", location: "L", description: "D", listerId, status: "PUBLISHED" } });
    expect((await expirePackages()).uncoveredUnpublished).toBe(1);
    expect(await statusOf("Legacy")).toBe("UNPUBLISHED");
    // with an active package, an admin-published listing without allocation is left alone
    await pkg(1);
    await prisma.property.create({ data: { title: "Admin-published", location: "L", description: "D", listerId, status: "PUBLISHED" } });
    await expirePackages();
    expect(await statusOf("Admin-published")).toBe("PUBLISHED");
  });
});
