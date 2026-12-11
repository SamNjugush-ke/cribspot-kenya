// T-048 (R-M9): indexes exist for the real query patterns; list endpoints are bounded.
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

const REQUIRED = [
  "Property_status_createdAt_idx",
  "Property_status_publishedAt_idx",
  "Property_listerId_status_idx",
  "Property_county_status_idx",
  "Property_featured_status_idx",
  "Unit_propertyId_idx",
  "Unit_rent_idx",
  "Unit_bedrooms_idx",
  "Image_propertyId_idx",
  "Favorite_propertyId_idx",
  "Subscription_userId_isActive_expiresAt_idx",
];

describe("indexes", () => {
  it("exist in the migrated database", async () => {
    const rows = await prisma.$queryRaw<{ indexname: string }[]>`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`;
    const have = new Set(rows.map((r) => r.indexname));
    expect(REQUIRED.filter((n) => !have.has(n))).toEqual([]);
  });
});

describe("pagination", () => {
  it("/api/properties/published: 100 per page at most, total in X-Total-Count, array shape kept", async () => {
    const l = await prisma.user.create({ data: { name: "L", email: "l@page.cribspot.test", password: "x", role: "LISTER" } });
    await prisma.property.createMany({
      data: Array.from({ length: 130 }, (_, i) => ({ title: `T${i}`, location: "L", description: "D", listerId: l.id, status: "PUBLISHED" as const })),
    });
    const first = await request(app).get("/api/properties/published");
    expect(Array.isArray(first.body)).toBe(true);
    expect(first.body).toHaveLength(100);
    expect(first.headers["x-total-count"]).toBe("130");
    const second = await request(app).get("/api/properties/published").query({ page: 2, limit: 100 });
    expect(second.body).toHaveLength(30);
    expect((await request(app).get("/api/properties/published").query({ limit: 5000 })).body).toHaveLength(100);
  });

  it("/api/admin/users: bounded pages with a total", async () => {
    const admin = await prisma.user.create({ data: { name: "A", email: "a@page.cribspot.test", password: "x", role: "SUPER_ADMIN" } });
    await prisma.user.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ name: `U${i}`, email: `u${i}@page.cribspot.test`, password: "x", role: "RENTER" as const })) });
    const r = await request(app).get("/api/admin/users").query({ page: 2, perPage: 5 }).set("Authorization", `Bearer ${generateToken({ id: admin.id, role: "SUPER_ADMIN" })}`);
    expect(r.body).toHaveLength(5);
    expect(r.headers["x-total-count"]).toBe("13");
  });
});
