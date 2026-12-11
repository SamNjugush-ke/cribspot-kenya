import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { prisma, truncateAll } from "./support/db";

const app = createApp();

describe("smoke", () => {
  beforeEach(async () => {
    await truncateAll();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("GET /health returns { ok: true }", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("GET /api/health returns 200", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
  });

  it("GET /api/properties returns 200 on an empty database", async () => {
    const res = await request(app).get("/api/properties");
    expect(res.status).toBe(200);
  });

  it("Prisma round-trip on the test database", async () => {
    const created = await prisma.amenity.create({ data: { name: "Smoke-test amenity" } });
    const found = await prisma.amenity.findUnique({ where: { id: created.id } });
    expect(found?.name).toBe("Smoke-test amenity");
    const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    expect(db.endsWith("_test")).toBe(true);
  });
});
