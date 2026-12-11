import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let token: string;
let userId: string;
let planId: string;

beforeEach(async () => {
  await truncateAll();
  const user = await prisma.user.create({
    data: { name: "Test Lister", email: "lister@sub.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER" },
  });
  userId = user.id;
  token = generateToken({ id: user.id, role: user.role });
  planId = (
    await prisma.subscriptionPlan.create({
      data: { name: "Test Plan", price: 1, durationInDays: 30, totalListings: 3, featuredListings: 1 },
    })
  ).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("R-C1: free subscription grant removed (T-020)", () => {
  it("POST /api/subscriptions no longer exists and creates nothing", async () => {
    const res = await request(app).post("/api/subscriptions").set("Authorization", `Bearer ${token}`).send({ planId });
    expect(res.status).toBe(404);
    expect(await prisma.subscription.count({ where: { userId } })).toBe(0);
  });

  it("GET /api/subscriptions/me is unchanged (no active package)", async () => {
    const res = await request(app).get("/api/subscriptions/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("No active subscription");
    expect(res.body.active.aggregate.activeCount).toBe(0);
  });

  it("GET /api/subscriptions/me returns stacked packages when active", async () => {
    await prisma.subscription.create({
      data: { userId, planId, expiresAt: new Date(Date.now() + 86_400_000), remainingListings: 3, remainingFeatured: 1 },
    });
    const res = await request(app).get("/api/subscriptions/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.aggregate).toMatchObject({ activeCount: 1, remainingListings: 3, totalListings: 3 });
    expect(res.body.primary.plan.name).toBe("Test Plan");
  });

  it("GET /api/subscriptions/usage is unchanged", async () => {
    const res = await request(app).get("/api/subscriptions/usage").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ remainingListings: 0, usedPublished: 0, activeCount: 0, expiresAtSoonest: null });
  });

  it("the read endpoints still require authentication", async () => {
    expect((await request(app).get("/api/subscriptions/me")).status).toBe(401);
    expect((await request(app).get("/api/subscriptions/usage")).status).toBe(401);
  });
});
