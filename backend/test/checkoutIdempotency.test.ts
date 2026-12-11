// T-037 (R-H8, HIGH-STAKES): per-attempt idempotency, double-submit guard, repeat purchases allowed.
// Daraja is mocked: initiateStkPush counts STK requests and stores a fake CheckoutRequestID.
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
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";
import { reserveCheckoutPayment } from "../src/modules/payments/checkout.service";
import { pgPool } from "../src/utils/prisma";

const app = createApp();
let userId: string, auth: string, planId: string;

const key = () => crypto.randomUUID();
let ipSeq = 0;
/** Each test client gets its own IP so the write limiter (30/min) never interferes. */
const init = (body: Record<string, unknown>, idemKey?: string, ip = `10.9.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`) => {
  const r = request(app).post("/api/payments/mpesa/init").set("Authorization", auth).set("X-Forwarded-For", ip);
  return (idemKey ? r.set("Idempotency-Key", idemKey) : r).send({ planId, phone: "0700000001", ...body });
};

beforeEach(async () => {
  await truncateAll();
  initiateStkPush.mockReset();
  initiateStkPush.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
    await new Promise((r) => setTimeout(r, 50));
    const CheckoutRequestID = `ws_CO_${paymentId}`;
    await prisma.payment.update({ where: { id: paymentId }, data: { externalRef: CheckoutRequestID } });
    return { CheckoutRequestID, MerchantRequestID: "m", CustomerMessage: "Success. Request accepted for processing" };
  });
  const u = await prisma.user.create({
    data: { name: "Buyer", email: "buyer@idem.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER" },
  });
  userId = u.id;
  auth = `Bearer ${generateToken({ id: u.id, role: "LISTER" })}`;
  planId = (await prisma.subscriptionPlan.create({ data: { name: "Starter", price: 1, durationInDays: 60, totalListings: 5, featuredListings: 1 } })).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

const markSuccess = (id: string) => prisma.payment.update({ where: { id }, data: { status: "SUCCESS" } });

describe("repeat purchases (R-H8)", () => {
  it("buying a plan again after a SUCCESS → a new PENDING payment and exactly one new STK request", async () => {
    const first = await init({}, key());
    expect(first.status).toBe(201);
    await markSuccess(first.body.paymentId);

    const again = await init({}, key());
    expect(again.status).toBe(201);
    expect(again.body.paymentId).not.toBe(first.body.paymentId);
    expect(initiateStkPush).toHaveBeenCalledTimes(2);
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: again.body.paymentId } });
    expect(p.status).toBe("PENDING");
    expect(p.idempotencyKey.startsWith(`${userId}:`)).toBe(true);
  });

  it("an old-format key row (pre-T-037) does not block a new purchase and is left untouched", async () => {
    const oldKey = `${userId}:${planId}:1:new`;
    const old = await prisma.payment.create({
      data: { userId, planId, amount: 1, status: "SUCCESS", provider: "MPESA", idempotencyKey: oldKey },
    });
    expect((await init({}, key())).status).toBe(201);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: old.id } })).idempotencyKey).toBe(oldKey);
  });

  it("two extensions of the same package both start an STK request", async () => {
    const sub = await prisma.subscription.create({
      data: { userId, planId, startedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), remainingListings: 1, remainingFeatured: 0, isActive: true },
    });
    const e1 = await init({ targetSubscriptionId: sub.id }, key());
    expect(e1.status).toBe(201);
    await markSuccess(e1.body.paymentId);
    const e2 = await init({ targetSubscriptionId: sub.id }, key());
    expect(e2.status).toBe(201);
    expect(initiateStkPush).toHaveBeenCalledTimes(2);
    expect(await prisma.payment.count({ where: { targetSubscriptionId: sub.id } })).toBe(2);
  });
});

describe("double submits", () => {
  it("two parallel submits (two clicks, two keys) → one payment and one STK request", async () => {
    const [a, b] = await Promise.all([init({}, key()), init({}, key())]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.paymentId).toBe(b.body.paymentId);
    expect(await prisma.payment.count()).toBe(1);
    expect(initiateStkPush).toHaveBeenCalledTimes(1);
  });

  it("ten simultaneous reservations (ten keys) → exactly one new payment (advisory lock)", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => reserveCheckoutPayment({ userId, planId, amount: 1, targetSubscriptionId: null, clientKey: key() }))
    );
    expect(results.filter((r) => r.kind === "NEW")).toHaveLength(1);
    expect(results.filter((r) => r.kind === "REUSED_PENDING")).toHaveLength(9);
    expect(await prisma.payment.count()).toBe(1);
  });

  it("a reservation waits for the (user, plan, target) advisory lock held by a concurrent attempt", async () => {
    const holder = await pgPool.connect();
    try {
      await holder.query("SELECT pg_advisory_lock(hashtext($1))", [`checkout:${userId}:${planId}:new`]);
      let settled = false;
      const pending = reserveCheckoutPayment({ userId, planId, amount: 1, targetSubscriptionId: null, clientKey: key() }).then((r) => {
        settled = true;
        return r;
      });
      await new Promise((r) => setTimeout(r, 400));
      expect(settled).toBe(false); // blocked behind the concurrent attempt
      await holder.query("SELECT pg_advisory_unlock(hashtext($1))", [`checkout:${userId}:${planId}:new`]);
      expect((await pending).kind).toBe("NEW");
    } finally {
      holder.release();
    }
  });

  it("two parallel replays of the same key → one payment and one STK request", async () => {
    const k = key();
    const [a, b] = await Promise.all([init({}, k), init({}, k)]);
    expect(a.body.paymentId).toBe(b.body.paymentId);
    expect(await prisma.payment.count()).toBe(1);
    expect(initiateStkPush).toHaveBeenCalledTimes(1);
  });

  it("a second attempt within 2 minutes reuses the PENDING payment; after 2 minutes a new attempt starts", async () => {
    const first = await init({}, key());
    const second = await init({}, key());
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ message: "Reused pending payment", paymentId: first.body.paymentId });
    expect(initiateStkPush).toHaveBeenCalledTimes(1);

    await prisma.payment.update({ where: { id: first.body.paymentId }, data: { createdAt: new Date(Date.now() - 3 * 60_000) } });
    const third = await init({}, key());
    expect(third.status).toBe(201);
    expect(initiateStkPush).toHaveBeenCalledTimes(2);
  });

  it("buying new and extending are separate attempts (different targets)", async () => {
    const sub = await prisma.subscription.create({
      data: { userId, planId, startedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), remainingListings: 1, remainingFeatured: 0, isActive: true },
    });
    expect((await init({}, key())).status).toBe(201);
    expect((await init({ targetSubscriptionId: sub.id }, key())).status).toBe(201);
    expect(initiateStkPush).toHaveBeenCalledTimes(2);
  });
});

describe("keys", () => {
  it("no header → a server-generated key; an invalid header → 400; a key reused for another plan → 409", async () => {
    const r = await init({});
    expect(r.status).toBe(201);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: r.body.paymentId } })).idempotencyKey).toMatch(new RegExp(`^${userId}:srv-`));

    expect((await init({}, "short")).status).toBe(400);
    expect((await init({}, "has:colon-and-more-chars")).status).toBe(400);

    const other = (await prisma.subscriptionPlan.create({ data: { name: "Other", price: 1, durationInDays: 30, totalListings: 1, featuredListings: 0 } })).id;
    const k = key();
    await prisma.payment.update({ where: { id: r.body.paymentId }, data: { status: "FAILED" } });
    expect((await init({}, k)).status).toBe(201);
    expect((await init({ planId: other }, k)).status).toBe(409);
  });

  it("a failed STK request marks the payment FAILED (502) so the next attempt is not held for 2 minutes", async () => {
    initiateStkPush.mockRejectedValueOnce(Object.assign(new Error("boom"), { response: { status: 500 } }));
    const r = await init({}, key());
    expect(r.status).toBe(502);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: r.body.paymentId } })).status).toBe("FAILED");
    expect((await init({}, key())).status).toBe(201);
  });
});
