// T-039c (R-H10): checkout, plan and admin-package contracts.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import crypto from "crypto";

const { initiateStkPush } = vi.hoisted(() => ({ initiateStkPush: vi.fn() }));
vi.mock("../src/utils/mpesa", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/utils/mpesa")>();
  return { ...actual, initiateStkPush, queryStkStatus: vi.fn() };
});

import { createApp } from "../src/app";
import { generateOpenApiDocument } from "../src/lib/openapi/document";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let lister: string, admin: string, listerId: string, planId: string;
let ipSeq = 0;
const ip = () => `10.6.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`;

beforeEach(async () => {
  await truncateAll();
  initiateStkPush.mockReset();
  initiateStkPush.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
    await prisma.payment.update({ where: { id: paymentId }, data: { externalRef: `ws_CO_${paymentId}` } });
    return { CheckoutRequestID: `ws_CO_${paymentId}` };
  });
  const l = await prisma.user.create({ data: { name: "L", email: "l@pc.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER" } });
  const a = await prisma.user.create({ data: { name: "A", email: "a@pc.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "SUPER_ADMIN" } });
  listerId = l.id;
  lister = `Bearer ${generateToken({ id: l.id, role: "LISTER" })}`;
  admin = `Bearer ${generateToken({ id: a.id, role: "SUPER_ADMIN" })}`;
  planId = (await prisma.subscriptionPlan.create({ data: { name: "Starter", price: 1, durationInDays: 60, totalListings: 5, featuredListings: 1 } })).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

const send = (method: "post" | "put" | "patch", path: string, auth: string, body: unknown) =>
  request(app)[method](path).set("Authorization", auth).set("X-Forwarded-For", ip()).send(body as object);

describe("checkout", () => {
  it("missing phone → 400 with the historical message; a client-sent amount is ignored (the plan price is charged)", async () => {
    const bad = await send("post", "/api/payments/mpesa/init", lister, { planId });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ message: "planId and phone are required", code: "VALIDATION_ERROR" });
    const r = await send("post", "/api/payments/mpesa/init", lister, { planId, phone: "0700000001", amount: 0, userId: "someone" });
    expect(r.status).toBe(201);
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: r.body.paymentId } });
    expect(p.amount).toBe(1);
    expect(p.userId).toBe(listerId);
    expect(initiateStkPush).toHaveBeenCalledWith(expect.objectContaining({ amount: 1 }));
  });

  it("the aliases are validated too", async () => {
    for (const path of ["/api/payments/checkout", "/api/payments/stkpush"]) {
      expect((await send("post", path, lister, { phone: "0700000001" }).set("Idempotency-Key", crypto.randomUUID())).status).toBe(400);
    }
  });
});

describe("plans (admin)", () => {
  it("price must be a whole number of at least 1; numeric strings are accepted; durations must be positive", async () => {
    const base = { name: "P", price: 5, durationInDays: 30, totalListings: 3, featuredListings: 1 };
    for (const bad of [{ price: 0 }, { price: 1.5 }, { price: -1 }, { durationInDays: 0 }, { totalListings: -1 }, { name: "" }]) {
      const r = await send("post", "/api/plans", admin, { ...base, ...bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.body.code).toBe("VALIDATION_ERROR");
    }
    const ok = await send("post", "/api/plans", admin, { ...base, price: "5" });
    expect(ok.status).toBe(201);
    expect(ok.body.price).toBe(5);
    expect((await send("put", `/api/plans/${ok.body.id}`, admin, { price: "abc" })).status).toBe(400);
    expect((await send("put", `/api/plans/${ok.body.id}`, admin, { price: 2 })).status).toBe(200);
  });
});

describe("admin packages", () => {
  it("grant, extend and reset-usage validate their bodies and keep the `{ error }` shape", async () => {
    const g = await send("post", "/api/admin/subscriptions/grant", admin, { planId });
    expect(g.status).toBe(400);
    expect(typeof g.body.error).toBe("string");
    const sub = await prisma.subscription.create({
      data: { userId: listerId, planId, startedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), remainingListings: 1, remainingFeatured: 0, isActive: true },
    });
    expect((await send("patch", `/api/admin/subscriptions/${sub.id}/extend`, admin, {})).body.error).toMatch(/days or expiresAt/);
    expect((await send("patch", `/api/admin/subscriptions/${sub.id}/extend`, admin, { days: -3 })).status).toBe(400);
    expect((await send("patch", `/api/admin/subscriptions/${sub.id}/reset-usage`, admin, { remainingListings: -1 })).status).toBe(400);
    expect((await send("patch", `/api/admin/subscriptions/${sub.id}/extend`, admin, { days: 7 })).status).toBeLessThan(300);
  });
});

describe("documentation", () => {
  it("every payment, plan and admin-package route is documented", () => {
    const doc = generateOpenApiDocument() as { paths: Record<string, Record<string, unknown>> };
    for (const [p, m] of [
      ["/api/payments/mpesa/init", "post"], ["/api/payments/checkout", "post"], ["/api/payments/stkpush", "post"],
      ["/api/payments/mine", "get"], ["/api/payments", "get"], ["/api/payments/mpesa/callback/{token}", "post"],
      ["/api/plans", "get"], ["/api/plans", "post"], ["/api/plans/admin", "get"], ["/api/plans/{id}", "put"], ["/api/plans/{id}", "delete"],
      ["/api/plans/{id}/toggle", "patch"], ["/api/plans/{id}/suspend", "patch"], ["/api/plans/{id}/resume", "patch"],
      ["/api/subscriptions/me", "get"], ["/api/subscriptions/usage", "get"],
      ["/api/admin/subscriptions", "get"], ["/api/admin/subscriptions/grant", "post"],
      ["/api/admin/subscriptions/{id}/extend", "patch"], ["/api/admin/subscriptions/{id}/reset-usage", "patch"],
    ]) {
      expect(doc.paths[p]?.[m], `${m} ${p}`).toBeDefined();
    }
  });
});
