// T-057 (§16.7, A-34): coupons — server-side price rule, validity, the reserve → redeem / release
// lifecycle tied to payments, concurrency on the last use, and audited administration.
// Daraja is mocked: initiateStkPush records the amount it was asked to charge.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import crypto from "crypto";

const { initiateStkPush } = vi.hoisted(() => ({ initiateStkPush: vi.fn() }));
vi.mock("../src/utils/mpesa", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/utils/mpesa")>();
  return { ...actual, initiateStkPush, queryStkStatus: vi.fn() };
});

import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { priceWithCoupon } from "../src/modules/coupons/coupon.service";
import { completeSuccessfulPayment } from "../src/modules/payments/mpesaCallback.service";
import { expireStalePayments } from "../src/jobs/paymentsTTL";
import { reserveCheckoutPayment } from "../src/modules/payments/checkout.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let admin: string, planId: string, otherPlanId: string;
const buyers: { id: string; auth: string }[] = [];
let ipSeq = 0;
const ip = () => `10.8.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`;

const start = (auth: string, body: Record<string, unknown>) =>
  request(app).post("/api/payments/mpesa/init").set("Authorization", auth).set("X-Forwarded-For", ip()).set("Idempotency-Key", crypto.randomUUID()).send({ planId, phone: "0700000001", ...body });
const quoteReq = (auth: string, body: Record<string, unknown>) => request(app).post("/api/payments/quote").set("Authorization", auth).send({ planId, ...body });
const newCoupon = (data: Record<string, unknown>) =>
  prisma.coupon.create({ data: { code: "SAVE", startsAt: new Date(Date.now() - 60_000), appliesToAllPlans: true, perUserLimit: 1, ...data } as never });

beforeEach(async () => {
  await truncateAll();
  initiateStkPush.mockReset();
  initiateStkPush.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
    const CheckoutRequestID = `ws_CO_${paymentId}`;
    await prisma.payment.update({ where: { id: paymentId }, data: { externalRef: CheckoutRequestID } });
    return { CheckoutRequestID, MerchantRequestID: "m", CustomerMessage: "Success. Request accepted for processing" };
  });
  buyers.length = 0;
  for (const n of ["a", "b"]) {
    const u = await prisma.user.create({ data: { name: n, email: `${n}@coupon.cribspot.test`, password: "x", role: "LISTER" } });
    buyers.push({ id: u.id, auth: `Bearer ${generateToken({ id: u.id, role: "LISTER" })}` });
  }
  const a = await prisma.user.create({ data: { name: "Admin", email: "admin@coupon.cribspot.test", password: "x", role: "ADMIN" } });
  admin = `Bearer ${generateToken({ id: a.id, role: "ADMIN" })}`;
  planId = (await prisma.subscriptionPlan.create({ data: { name: "Gold", price: 1000, durationInDays: 30, totalListings: 5, featuredListings: 1 } })).id;
  otherPlanId = (await prisma.subscriptionPlan.create({ data: { name: "Silver", price: 500, durationInDays: 30, totalListings: 2, featuredListings: 0 } })).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("price rule", () => {
  it("payable = max(1, ceil(list − discount)); never free", () => {
    expect(priceWithCoupon(1000, { percentOff: 15, amountOff: null })).toEqual({ listPriceKes: 1000, discountKes: 150, payableKes: 850 });
    expect(priceWithCoupon(999, { percentOff: 33, amountOff: null }).payableKes).toBe(670); // 669.33 → 670
    expect(priceWithCoupon(1, { percentOff: 100, amountOff: null }).payableKes).toBe(1);
    expect(priceWithCoupon(300, { percentOff: null, amountOff: 500 })).toEqual({ listPriceKes: 300, discountKes: 299, payableKes: 1 });
  });
});

describe("quote", () => {
  it("prices with a valid coupon (case-insensitive) and names every refusal precisely", async () => {
    await newCoupon({ code: "SAVE", percentOff: 10, description: "Ten off" });
    const ok = await quoteReq(buyers[0].auth, { couponCode: "save" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ listPriceKes: 1000, discountKes: 100, payableKes: 900, coupon: { code: "SAVE", percentOff: 10 } });
    expect((await quoteReq(buyers[0].auth, {})).body).toMatchObject({ payableKes: 1000, coupon: null });

    const code = async (body: Record<string, unknown>) => (await quoteReq(buyers[0].auth, body)).body.code;
    expect(await code({ couponCode: "NOPE" })).toBe("COUPON_NOT_FOUND");
    await newCoupon({ code: "OFF", amountOff: 5, isActive: false });
    expect(await code({ couponCode: "OFF" })).toBe("COUPON_INACTIVE");
    await newCoupon({ code: "LATER", amountOff: 5, startsAt: new Date(Date.now() + 86_400_000) });
    expect(await code({ couponCode: "LATER" })).toBe("COUPON_NOT_STARTED");
    await newCoupon({ code: "OLD", amountOff: 5, endsAt: new Date(Date.now() - 1000) });
    expect(await code({ couponCode: "OLD" })).toBe("COUPON_EXPIRED");
    const silverOnly = await newCoupon({ code: "SILVER", amountOff: 5, appliesToAllPlans: false });
    await prisma.couponPlan.create({ data: { couponId: silverOnly.id, subscriptionPlanId: otherPlanId } });
    expect(await code({ couponCode: "SILVER" })).toBe("COUPON_NOT_FOR_PLAN");
    expect((await quoteReq(buyers[0].auth, { couponCode: "SILVER", planId: otherPlanId })).body.payableKes).toBe(495);
  });
});

describe("checkout with a coupon", () => {
  it("charges the discounted price, snapshots it on the payment and reserves the coupon", async () => {
    const c = await newCoupon({ code: "SAVE", percentOff: 25 });
    const r = await start(buyers[0].auth, { couponCode: "save" });
    expect(r.status).toBe(201);
    expect(initiateStkPush.mock.calls[0][0].amount).toBe(750);
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: r.body.paymentId } });
    expect(p).toMatchObject({ amount: 750, listPriceKes: 1000, discountKes: 250, couponId: c.id });
    expect(await prisma.couponRedemption.findUniqueOrThrow({ where: { paymentId: p.id } })).toMatchObject({ status: "RESERVED", discountKes: 250 });
    // a client-sent amount is ignored (T-039c), and a bad coupon starts nothing
    const bad = await start(buyers[1].auth, { couponCode: "NOPE", amount: 1 });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("COUPON_NOT_FOUND");
    expect(initiateStkPush).toHaveBeenCalledTimes(1);
    expect(await prisma.payment.count()).toBe(1);
  });

  it("the last use goes to exactly one of two simultaneous buyers", async () => {
    await newCoupon({ code: "ONCE", amountOff: 100, maxRedemptions: 1 });
    const [x, y] = await Promise.all([start(buyers[0].auth, { couponCode: "ONCE" }), start(buyers[1].auth, { couponCode: "ONCE" })]);
    expect([x.status, y.status].sort()).toEqual([201, 400]);
    expect([x.body.code, y.body.code]).toContain("COUPON_LIMIT_REACHED");
    expect(await prisma.couponRedemption.count()).toBe(1);
  });

  it("ten buyers reserving the last use at the same moment: exactly one gets it (coupon row lock)", async () => {
    await newCoupon({ code: "RACE", amountOff: 100, maxRedemptions: 1 });
    const users = await Promise.all(
      Array.from({ length: 10 }, (_, i) => prisma.user.create({ data: { name: `r${i}`, email: `r${i}@race.cribspot.test`, password: "x", role: "LISTER" } }))
    );
    // different users → different checkout advisory locks: only the coupon row lock serialises them
    const results = await Promise.allSettled(
      users.map((u) => reserveCheckoutPayment({ userId: u.id, planId, amount: 1000, targetSubscriptionId: null, clientKey: null, couponCode: "RACE" }))
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected" && (r.reason as { code?: string }).code === "COUPON_LIMIT_REACHED")).toHaveLength(9);
    expect(await prisma.couponRedemption.count()).toBe(1);
  });

  it("SUCCESS redeems; FAILED and EXPIRED release (the use becomes available again); per-user limit", async () => {
    await newCoupon({ code: "ONCE", amountOff: 100, maxRedemptions: 1 });
    // buyer A pays → REDEEMED; the coupon is used up
    const a = await start(buyers[0].auth, { couponCode: "ONCE" });
    await completeSuccessfulPayment(a.body.paymentId, "RCPT000001");
    expect((await prisma.couponRedemption.findUniqueOrThrow({ where: { paymentId: a.body.paymentId } })).status).toBe("REDEEMED");
    expect((await quoteReq(buyers[1].auth, { couponCode: "ONCE" })).body.code).toBe("COUPON_LIMIT_REACHED");
    expect((await quoteReq(buyers[0].auth, { couponCode: "ONCE" })).body.code).toBe("COUPON_LIMIT_REACHED");

    // a second coupon: A's payment expires → RELEASED → B can use it
    await newCoupon({ code: "TWO", amountOff: 100, maxRedemptions: 1 });
    const a2 = await start(buyers[0].auth, { couponCode: "TWO", planId: otherPlanId });
    await prisma.payment.update({ where: { id: a2.body.paymentId }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
    await expireStalePayments();
    expect((await prisma.couponRedemption.findUniqueOrThrow({ where: { paymentId: a2.body.paymentId } })).status).toBe("RELEASED");
    expect((await quoteReq(buyers[1].auth, { couponCode: "TWO" })).status).toBe(200);

    // a third coupon: the STK request fails → payment FAILED (502) → RELEASED → B can use it
    await newCoupon({ code: "THREE", amountOff: 100, maxRedemptions: 1 });
    initiateStkPush.mockRejectedValueOnce(new Error("network down"));
    const a3 = await start(buyers[0].auth, { couponCode: "THREE", planId: otherPlanId });
    expect(a3.status).toBe(502);
    const failed = await prisma.payment.findFirstOrThrow({ where: { couponId: { not: null }, status: "FAILED" } });
    expect((await prisma.couponRedemption.findUniqueOrThrow({ where: { paymentId: failed.id } })).status).toBe("RELEASED");
    expect((await quoteReq(buyers[1].auth, { couponCode: "THREE" })).status).toBe(200);

    // per-user limit counts the user's own uses
    await newCoupon({ code: "MINE", amountOff: 10, perUserLimit: 1 });
    const m = await start(buyers[1].auth, { couponCode: "MINE" });
    expect(m.status).toBe(201);
    expect((await quoteReq(buyers[1].auth, { couponCode: "MINE" })).body.code).toBe("COUPON_USER_LIMIT_REACHED");
    expect((await quoteReq(buyers[0].auth, { couponCode: "MINE" })).status).toBe(200);
  });
});

describe("administration", () => {
  it("is for MANAGE_PACKAGES, validates, audits, and protects used coupons", async () => {
    expect((await request(app).get("/api/admin/coupons").set("Authorization", buyers[0].auth)).status).toBe(403);
    const both = await request(app).post("/api/admin/coupons").set("Authorization", admin).send({ code: "X1", percentOff: 10, amountOff: 5, appliesToAllPlans: true });
    expect(both.status).toBe(400);
    const none = await request(app).post("/api/admin/coupons").set("Authorization", admin).send({ code: "X2", appliesToAllPlans: true });
    expect(none.status).toBe(400);
    const noPlans = await request(app).post("/api/admin/coupons").set("Authorization", admin).send({ code: "X3", percentOff: 10 });
    expect(noPlans.status).toBe(400);
    const c = await request(app).post("/api/admin/coupons").set("Authorization", admin).send({ code: "launch", percentOff: 20, planIds: [planId], maxRedemptions: 5 });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ code: "LAUNCH", plans: [{ id: planId, name: "Gold" }], redeemed: 0, reserved: 0 });
    expect((await request(app).post("/api/admin/coupons").set("Authorization", admin).send({ code: "LAUNCH", percentOff: 5, appliesToAllPlans: true })).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: "COUPON_CREATED" } })).toBe(1);

    // the database refuses a coupon with two discounts even if the API were bypassed
    await expect(prisma.coupon.create({ data: { code: "RAW", percentOff: 10, amountOff: 10, startsAt: new Date() } })).rejects.toThrow();

    await start(buyers[0].auth, { couponCode: "LAUNCH" });
    const edit = await request(app).patch(`/api/admin/coupons/${c.body.id}`).set("Authorization", admin).send({ percentOff: 50 });
    expect(edit.status).toBe(409);
    expect((await request(app).patch(`/api/admin/coupons/${c.body.id}`).set("Authorization", admin).send({ maxRedemptions: 10 })).body.maxRedemptions).toBe(10);
    expect((await request(app).delete(`/api/admin/coupons/${c.body.id}`).set("Authorization", admin)).status).toBe(409);
    const red = await request(app).get(`/api/admin/coupons/${c.body.id}/redemptions`).set("Authorization", admin);
    expect(red.body).toHaveLength(1);
    expect(red.body[0]).toMatchObject({ status: "RESERVED", discountKes: 200, payment: { amount: 800 } });

    expect((await request(app).post(`/api/admin/coupons/${c.body.id}/deactivate`).set("Authorization", admin)).body.isActive).toBe(false);
    expect((await quoteReq(buyers[1].auth, { couponCode: "LAUNCH" })).body.code).toBe("COUPON_INACTIVE");
    expect(await prisma.auditLog.count({ where: { action: { in: ["COUPON_UPDATED", "COUPON_DEACTIVATED"] } } })).toBe(2);
  });
});
