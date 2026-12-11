// T-035 (R-H5, §16.6 Q-1 … Q-12): package types, allocation ledger, atomic allowances (rentals).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import type { PlanScope } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { backfillAllocations } from "../src/modules/allowances/allowance.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let lister: { id: string; auth: string };
let admin: string;
let ipSeq = 0;
const ip = () => `10.3.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`;

async function pkg(opts: { listings: number; featured?: number; days?: number; scope?: PlanScope; name?: string }) {
  const plan = await prisma.subscriptionPlan.create({
    data: { name: opts.name ?? `P${Math.random()}`, price: 1, durationInDays: 30, totalListings: Math.max(1, opts.listings), featuredListings: opts.featured ?? 0, scope: opts.scope ?? "RENTAL" },
  });
  return prisma.subscription.create({
    data: { userId: lister.id, planId: plan.id, startedAt: new Date(), expiresAt: new Date(Date.now() + (opts.days ?? 30) * 86_400_000), remainingListings: opts.listings, remainingFeatured: opts.featured ?? 0, isActive: true },
  });
}
/** A listing that passes the publish checks. */
const listing = (title = "Complete listing") =>
  prisma.property.create({
    data: {
      title, location: "Kilimani", description: "A complete description of the place.", county: "Nairobi", constituency: "Dagoretti North", ward: "Kilimani", listerId: lister.id,
      units: { create: [{ type: "Apartment", bedrooms: 2, bathrooms: 1, rent: 30000, available: 1, count: 1, rented: 0, status: "AVAILABLE" }] },
      images: { create: [{ url: "/uploads/properties/x/a.png" }] },
    },
  });
const publish = (id: string) => request(app).patch(`/api/properties/${id}/publish`).set("Authorization", lister.auth).set("X-Forwarded-For", ip());
const setStatus = (id: string, newStatus: string) => request(app).patch(`/api/properties/${id}/status`).set("Authorization", lister.auth).set("X-Forwarded-For", ip()).send({ newStatus });
const feature = (id: string, on = true) => request(app).post(`/api/properties/${id}/${on ? "feature" : "unfeature"}`).set("Authorization", lister.auth).set("X-Forwarded-For", ip());
const remaining = async (subId: string) => prisma.subscription.findUniqueOrThrow({ where: { id: subId } });

beforeEach(async () => {
  await truncateAll();
  const u = await prisma.user.create({ data: { name: "L", email: "l@al.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER", phone: "254711000041" } });
  lister = { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role: "LISTER" })}` };
  const a = await prisma.user.create({ data: { name: "A", email: "a@al.cribspot.test", password: "x", role: "SUPER_ADMIN" } });
  admin = `Bearer ${generateToken({ id: a.id, role: "SUPER_ADMIN" })}`;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("publishing (Q-4) and concurrency", () => {
  it("parallel publishes of two listings on the LAST allowance → exactly one succeeds", async () => {
    const sub = await pkg({ listings: 1 });
    const [a, b] = await Promise.all([listing("A"), listing("B")]);
    const results = await Promise.all([publish(a.id), publish(b.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe("INSUFFICIENT_RENTAL_LISTING_ALLOWANCE");
    expect((await remaining(sub.id)).remainingListings).toBe(0);
    expect(await prisma.allowanceAllocation.count({ where: { releasedAt: null } })).toBe(1);
    expect(await prisma.property.count({ where: { status: "PUBLISHED" } })).toBe(1);
  });

  it("uses the soonest-expiring package first and records publishedAt", async () => {
    const later = await pkg({ listings: 3, days: 60 });
    const sooner = await pkg({ listings: 3, days: 10 });
    const p = await listing();
    expect((await publish(p.id)).status).toBe(200);
    expect((await remaining(sooner.id)).remainingListings).toBe(2);
    expect((await remaining(later.id)).remainingListings).toBe(3);
    const alloc = await prisma.allowanceAllocation.findFirstOrThrow();
    expect(alloc.subscriptionId).toBe(sooner.id);
    expect((await prisma.property.findUniqueOrThrow({ where: { id: p.id } })).publishedAt).not.toBeNull();
  });

  it("a BNB package's allowance can never publish a rental (Q-2)", async () => {
    await pkg({ listings: 5, scope: "BNB" });
    const p = await listing();
    const r = await publish(p.id);
    expect(r.status).toBe(409);
  });
});

describe("unpublishing never returns the allowance (Q-6, A-31)", () => {
  it("publish 2→1, unpublish stays 1 (released), republish 1→0", async () => {
    const sub = await pkg({ listings: 2 });
    const p = await listing();
    await publish(p.id).expect(200);
    expect((await remaining(sub.id)).remainingListings).toBe(1);
    expect((await setStatus(p.id, "UNPUBLISHED")).status).toBe(200);
    expect((await remaining(sub.id)).remainingListings).toBe(1);
    const released = await prisma.allowanceAllocation.findFirstOrThrow();
    expect(released.releaseReason).toBe("UNPUBLISHED");
    expect((await setStatus(p.id, "PUBLISHED")).status).toBe(200);
    expect((await remaining(sub.id)).remainingListings).toBe(0);
    expect(await prisma.allowanceAllocation.count()).toBe(2);
  });
});

describe("featuring (Q-5, Q-8) — owner-writable featured removed", () => {
  it("feature uses a featured allowance; unfeature does not return it; unpublishing a featured listing ends both", async () => {
    const sub = await pkg({ listings: 2, featured: 2 });
    const p = await listing();
    expect((await feature(p.id)).status).toBe(400); // not published yet
    await publish(p.id).expect(200);
    expect((await feature(p.id)).status).toBe(200);
    expect((await remaining(sub.id)).remainingFeatured).toBe(1);
    expect((await feature(p.id, false)).status).toBe(200);
    expect((await remaining(sub.id)).remainingFeatured).toBe(1);
    await feature(p.id).expect(200);
    expect((await remaining(sub.id)).remainingFeatured).toBe(0);
    await setStatus(p.id, "UNPUBLISHED").expect(200);
    const after = await prisma.property.findUniqueOrThrow({ where: { id: p.id } });
    expect(after.featured).toBe(false);
    expect(await prisma.allowanceAllocation.count({ where: { releasedAt: null } })).toBe(0);
  });

  it("no featured allowance → 409; PATCH with featured → 400 FORBIDDEN_FIELDS", async () => {
    await pkg({ listings: 2, featured: 0 });
    const p = await listing();
    await publish(p.id).expect(200);
    const r = await feature(p.id);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("INSUFFICIENT_RENTAL_FEATURED_ALLOWANCE");
    const patch = await request(app).patch(`/api/properties/${p.id}`).set("Authorization", lister.auth).set("X-Forwarded-For", ip()).send({ featured: true });
    expect(patch.status).toBe(400);
    expect(patch.body.code).toBe("FORBIDDEN_FIELDS");
  });

  it("an admin unpublishing a listing releases its allocations with reason ADMIN", async () => {
    await pkg({ listings: 1, featured: 1 });
    const p = await listing();
    await publish(p.id).expect(200);
    await feature(p.id).expect(200);
    await request(app).patch(`/api/admin/properties/${p.id}`).set("Authorization", admin).send({ status: "UNPUBLISHED" }).expect(200);
    const rows = await prisma.allowanceAllocation.findMany();
    expect(rows.every((r) => r.releaseReason === "ADMIN")).toBe(true);
  });
});

describe("backfill and read model", () => {
  it("the backfill is idempotent and never decrements remainders", async () => {
    const sub = await pkg({ listings: 4, featured: 1 });
    const p = await listing();
    await prisma.property.update({ where: { id: p.id }, data: { status: "PUBLISHED", featured: true } });
    const first = await backfillAllocations();
    expect(first).toMatchObject({ listingAllocations: 1, featuredAllocations: 1, publishedAtFilled: 1 });
    const second = await backfillAllocations();
    expect(second).toMatchObject({ listingAllocations: 0, featuredAllocations: 0, alreadyCovered: 2, publishedAtFilled: 0 });
    expect(await prisma.allowanceAllocation.count()).toBe(2);
    const s = await remaining(sub.id);
    expect([s.remainingListings, s.remainingFeatured]).toEqual([4, 1]);
  });

  it("GET /api/me/allowances reports remaining, in use and the covered listings per package", async () => {
    await pkg({ listings: 3, featured: 1, name: "Starter" });
    const p = await listing("Covered");
    await publish(p.id).expect(200);
    const r = await request(app).get("/api/me/allowances").set("Authorization", lister.auth);
    expect(r.status).toBe(200);
    expect(r.body.totals.listings).toEqual({ remaining: 2, inUse: 1, used: 1, granted: 3 });
    expect(r.body.packages[0].plan.name).toBe("Starter");
    expect(r.body.packages[0].listings).toEqual([{ propertyId: p.id, title: "Covered", kind: "RENTAL_LISTING" }]);
  });
});

describe("plans (Q-1, Q-12)", () => {
  it("rental rules are enforced; BNB/MIXED need BnB allowances (see packageTypes.test.ts)", async () => {
    const base = { name: "X", price: 1, durationInDays: 30, totalListings: 3, featuredListings: 1 };
    const post = (b: object) => request(app).post("/api/plans").set("Authorization", admin).set("X-Forwarded-For", ip()).send(b);
    expect((await post({ ...base, scope: "BNB" })).status).toBe(400);
    expect((await post({ ...base, scope: "MIXED" })).status).toBe(400);
    expect((await post({ ...base, totalListings: 0, featuredListings: 0 })).status).toBe(400);
    expect((await post({ ...base, featuredListings: 4 })).status).toBe(400);
    const ok = await post(base);
    expect(ok.status).toBe(201);
    expect(ok.body.scope).toBe("RENTAL");
  });
});
