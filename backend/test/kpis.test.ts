// T-041 (R-M16, R-M17, R-L10, R-L14): KPIs from server aggregates over all rows.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();

beforeEach(async () => {
  await truncateAll();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/analytics/summary", () => {
  it("revenue counts SUCCESS payments only; managed users exclude staff; listers and renters reported", async () => {
    const sup = await prisma.user.create({ data: { name: "S", email: "s@k.cribspot.test", password: "x", role: "SUPER_ADMIN" } });
    await prisma.user.create({ data: { name: "A", email: "a@k.cribspot.test", password: "x", role: "ADMIN" } });
    const lister = await prisma.user.create({ data: { name: "L", email: "l@k.cribspot.test", password: "x", role: "LISTER" } });
    await prisma.user.create({ data: { name: "R", email: "r@k.cribspot.test", password: "x", role: "RENTER" } });
    const plan = await prisma.subscriptionPlan.create({ data: { name: "P", price: 5, durationInDays: 30, totalListings: 1, featuredListings: 0 } });
    for (const [status, amount, key] of [["SUCCESS", 5, "k1"], ["SUCCESS", 5, "k2"], ["FAILED", 5, "k3"], ["PENDING", 5, "k4"]] as const) {
      await prisma.payment.create({ data: { userId: lister.id, planId: plan.id, amount, status, provider: "MPESA", idempotencyKey: key } });
    }
    const r = await request(app).get("/api/analytics/summary").set("Authorization", `Bearer ${generateToken({ id: sup.id, role: "SUPER_ADMIN" })}`);
    expect(r.status).toBe(200);
    expect(r.body.payments).toMatchObject({ totalAmountKes: 10, totalAmount: 10, count: 4, successCount: 2 });
    expect(r.body.users).toMatchObject({ total: 4, admins: 2, managed: 2, listers: 1, renters: 1 });
  });
});

describe("GET /api/properties/mine counts", () => {
  it("counts every listing of the caller, beyond the page size", async () => {
    const l = await prisma.user.create({ data: { name: "L", email: "l2@k.cribspot.test", password: "x", role: "LISTER" } });
    await prisma.property.createMany({
      data: Array.from({ length: 60 }, (_, i) => ({ title: `T${i}`, location: "L", description: "D", listerId: l.id, status: i < 40 ? ("UNPUBLISHED" as const) : ("DRAFT" as const) })),
    });
    const r = await request(app).get("/api/properties/mine").query({ limit: 50 }).set("Authorization", `Bearer ${generateToken({ id: l.id, role: "LISTER" })}`);
    expect(r.body.items).toHaveLength(50);
    expect(r.body.counts).toEqual({ total: 60, PUBLISHED: 0, DRAFT: 20, UNPUBLISHED: 40, featured: 0 });
  });
});
