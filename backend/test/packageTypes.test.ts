// W4-B8 (H-034, A-32, §16.6 Q-1/Q-12): BnB and Mixed packages. Activation, extension and admin
// grant/reset credit BnB allowances; Rental packages behave exactly as before; plan type rules.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { completeSuccessfulPayment } from "../src/modules/payments/mpesaCallback.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let userId: string;
let admin: string;
let n = 0;
const ip = () => `10.88.${Math.floor(n / 250)}.${(n++ % 250) + 1}`;
const send = (method: "post" | "put" | "patch", path: string, body: object) =>
  request(app)[method](path).set("Authorization", admin).set("X-Forwarded-For", ip()).send(body);

type Scope = "RENTAL" | "BNB" | "MIXED";
const plan = (scope: Scope, a: { r: number; rf: number; s: number; sf: number }) =>
  prisma.subscriptionPlan.create({
    data: { name: `${scope}-${n++}`, price: 1, durationInDays: 30, scope, totalListings: a.r, featuredListings: a.rf, stayListings: a.s, stayFeatured: a.sf },
  });
const pay = async (planId: string, targetSubscriptionId: string | null = null) => {
  const p = await prisma.payment.create({
    data: { userId, planId, amount: 1, status: "PENDING", provider: "MPESA", externalRef: `ws_${n++}`, idempotencyKey: `${userId}:k${n++}`, targetSubscriptionId },
  });
  expect(await completeSuccessfulPayment(p.id, null)).toBe(true);
};
const allowances = (s: { remainingListings: number; remainingFeatured: number; remainingStayListings: number; remainingStayFeatured: number }) => [
  s.remainingListings,
  s.remainingFeatured,
  s.remainingStayListings,
  s.remainingStayFeatured,
];
const subsOf = () => prisma.subscription.findMany({ where: { userId }, orderBy: { startedAt: "asc" } });

beforeEach(async () => {
  await truncateAll();
  const pw = await bcrypt.hash("x".repeat(12), 4);
  userId = (await prisma.user.create({ data: { name: "L", email: "l@pt.cribspot.test", password: pw, role: "LISTER" } })).id;
  const a = await prisma.user.create({ data: { name: "A", email: "a@pt.cribspot.test", password: pw, role: "SUPER_ADMIN" } });
  admin = `Bearer ${generateToken({ id: a.id, role: "SUPER_ADMIN" })}`;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("M-PESA activation and extension", () => {
  it("a RENTAL package activates and extends exactly as before: rental allowances only", async () => {
    const p = await plan("RENTAL", { r: 5, rf: 1, s: 0, sf: 0 });
    await pay(p.id);
    const [sub] = await subsOf();
    expect(allowances(sub)).toEqual([5, 1, 0, 0]);
    await pay(p.id, sub.id);
    expect(allowances((await subsOf())[0])).toEqual([10, 2, 0, 0]);
  });

  it("a BNB package credits BnB allowances on purchase and on extension", async () => {
    const p = await plan("BNB", { r: 0, rf: 0, s: 4, sf: 2 });
    await pay(p.id);
    const [sub] = await subsOf();
    expect(allowances(sub)).toEqual([0, 0, 4, 2]);
    await pay(p.id, sub.id);
    expect(allowances((await subsOf())[0])).toEqual([0, 0, 8, 4]);
  });

  it("a MIXED package credits both kinds", async () => {
    const p = await plan("MIXED", { r: 2, rf: 1, s: 3, sf: 1 });
    await pay(p.id);
    expect(allowances((await subsOf())[0])).toEqual([2, 1, 3, 1]);
  });
});

describe("admin grant, extend and reset", () => {
  it("grant creates and tops up per type; reset to defaults restores BnB allowances; extend changes only the date", async () => {
    const rental = await plan("RENTAL", { r: 5, rf: 1, s: 0, sf: 0 });
    const bnb = await plan("BNB", { r: 0, rf: 0, s: 4, sf: 2 });
    expect((await send("post", "/api/admin/subscriptions/grant", { userId, planId: rental.id })).body.mode).toBe("created");
    // A BnB grant never tops up the rental package (allowances are drawn per type): it gets its own.
    const g1 = await send("post", "/api/admin/subscriptions/grant", { userId, planId: bnb.id });
    expect(g1.body.mode).toBe("created");
    expect(allowances(g1.body.subscription)).toEqual([0, 0, 4, 2]);
    const g2 = await send("post", "/api/admin/subscriptions/grant", { userId, planId: bnb.id });
    expect(g2.body.mode).toBe("extended");
    expect(allowances(g2.body.subscription)).toEqual([0, 0, 8, 4]);
    const g3 = await send("post", "/api/admin/subscriptions/grant", { userId, planId: rental.id });
    expect(g3.body.mode).toBe("extended");
    expect(allowances(g3.body.subscription)).toEqual([10, 2, 0, 0]);

    const bnbSub = g2.body.subscription.id as string;
    await prisma.subscription.update({ where: { id: bnbSub }, data: { remainingStayListings: 0, remainingStayFeatured: 0 } });
    const r = await send("patch", `/api/admin/subscriptions/${bnbSub}/reset-usage`, { resetToPlanDefaults: true });
    expect(r.status).toBe(200);
    expect(allowances(r.body)).toEqual([0, 0, 4, 2]);
    const e = await send("patch", `/api/admin/subscriptions/${bnbSub}/extend`, { days: 7 });
    expect(e.status).toBe(200);
    expect(allowances(e.body)).toEqual([0, 0, 4, 2]);
  });
});

describe("plan API (§16.6)", () => {
  const base = { name: "P", price: 1, durationInDays: 30 };
  const post = (b: object) => send("post", "/api/plans", { ...base, name: `P${n++}`, ...b });

  it("type rules: RENTAL rental ≥ 1 and BnB 0; BNB BnB ≥ 1 and rental 0; MIXED both ≥ 1; featured ≤ listings", async () => {
    expect((await post({ scope: "RENTAL", totalListings: 3, featuredListings: 1 })).status).toBe(201);
    expect((await post({ scope: "RENTAL", totalListings: 3, stayListings: 1 })).status).toBe(400);
    expect((await post({ scope: "BNB", stayListings: 2, stayFeatured: 1 })).body).toMatchObject({ scope: "BNB", totalListings: 0, stayListings: 2 });
    expect((await post({ scope: "BNB", stayListings: 2, totalListings: 1 })).status).toBe(400);
    expect((await post({ scope: "BNB", stayListings: 0 })).status).toBe(400);
    expect((await post({ scope: "BNB", stayListings: 2, stayFeatured: 3 })).status).toBe(400);
    expect((await post({ scope: "MIXED", totalListings: 1, stayListings: 1 })).status).toBe(201);
    expect((await post({ scope: "MIXED", totalListings: 1, stayListings: 0 })).status).toBe(400);
    expect((await post({ scope: "MIXED", totalListings: 0, stayListings: 1 })).status).toBe(400);
    expect((await post({ scope: "OTHER", totalListings: 1 })).status).toBe(400);
    // Partial updates are checked against the whole package.
    const b = (await post({ scope: "BNB", stayListings: 2 })).body;
    expect((await send("put", `/api/plans/${b.id}`, { totalListings: 1 })).status).toBe(400);
    expect((await send("put", `/api/plans/${b.id}`, { stayFeatured: 2 })).status).toBe(200);
  });

  it("the type can change while unused and is locked once a subscription exists", async () => {
    const p = (await post({ scope: "RENTAL", totalListings: 2 })).body;
    const toMixed = await send("put", `/api/plans/${p.id}`, { scope: "MIXED", stayListings: 1 });
    expect(toMixed.status).toBe(200);
    expect(toMixed.body.scope).toBe("MIXED");
    await pay(p.id);
    const locked = await send("put", `/api/plans/${p.id}`, { scope: "RENTAL", stayListings: 0 });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe("PLAN_TYPE_LOCKED");
    expect((await prisma.subscriptionPlan.findUniqueOrThrow({ where: { id: p.id } })).scope).toBe("MIXED");
    expect((await send("put", `/api/plans/${p.id}`, { scope: "MIXED", price: 2 })).status).toBe(200);
  });
});
