// W5b (SC-21, A-57): every business figure is a platform setting. One test per setting proves the server uses the
// stored value (0 where allowed); in-flight reservations keep the deadlines and terms they were given; the public
// endpoint shows the figures; the admin editor is permission-gated, validated and audited.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { runBnbTimers } from "../src/modules/stays/timers";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { invalidateRules, publicRules, RULE_DEFAULTS, type PlatformRules } from "../src/modules/settings/platformRules";
import { listingQualityProblems } from "../src/modules/properties/listingQuality";
import { priceWithCoupon } from "../src/modules/coupons/coupon.service";
import { legacyPayNow } from "./support/legacy";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const H = 3_600_000;
let seq = 0;
let superAuth: string, adminAuth: string, hostId: string, guestId: string, listingId: string;
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
const clone = (): PlatformRules => JSON.parse(JSON.stringify(RULE_DEFAULTS));

async function setRules(change: (r: PlatformRules) => void, reason = "Test change") {
  const r = clone();
  change(r);
  const res = await request(app).put("/api/admin/platform-rules").set("Authorization", superAuth).send({ rules: r, reason });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res;
}
const book = async (a = 20, b = 22) => {
  const { reservation } = await engine.requestStay(guestId, `pr-${seq++}-abcdefghijkl`, { listingId, checkIn: day(a), checkOut: day(b), guests: 1 });
  return prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } });
};
const near = (d: Date | null | undefined, ms: number) => expect(Math.abs((d?.getTime() ?? 0) - (Date.now() + ms))).toBeLessThan(60_000);

beforeEach(async () => {
  await truncateAll();
  invalidateRules();
  const mk = async (role: "SUPER_ADMIN" | "ADMIN" | "LISTER" | "RENTER") => {
    const u = await prisma.user.create({ data: { name: role, email: `${role.toLowerCase()}-${seq++}@pr.cribspot.test`, password: "x", role, phone: `2547${String(30000000 + seq++).slice(-8)}` } });
    return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
  };
  superAuth = (await mk("SUPER_ADMIN")).auth;
  adminAuth = (await mk("ADMIN")).auth;
  hostId = (await mk("LISTER")).id;
  guestId = (await mk("RENTER")).id;
  listingId = (await prisma.stayListing.create({ data: { hostId, slug: `pr-${seq++}`, title: "Rules stay", status: "PUBLISHED", nightlyPriceKes: 1000, maxGuests: 2, county: "Nairobi", cancellationPolicy: "FLEXIBLE" } })).id;
  await prisma.hostPaymentMethod.create({ data: { hostId, type: "MPESA_TILL", tillNumber: "123456" } });
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  // The test database is shared with the e2e server: never leave changed rules behind.
  await prisma.systemSetting.deleteMany();
  invalidateRules();
  await prisma.$disconnect();
});

describe("reading and editing", () => {
  it("public endpoint shows the defaults; the editor is gated, validated (0 only where allowed) and audited", async () => {
    const pub0 = (await request(app).get("/api/settings/public")).body;
    const { currentFee, ...pubRules } = pub0;
    expect(pubRules).toEqual(publicRules(RULE_DEFAULTS));
    expect(currentFee).toMatchObject({ type: "PERCENT", percentBp: 400, description: "4%" });
    expect(pub0.payments).toEqual({ releaseDelayDays: 7, minWithdrawalKes: 500, payoutCoolingOffHours: 48, maxOpenWithdrawals: 1, cribspotBearsMpesaCharges: true });
    // W6-0: the anti-abuse limits are never in the public payload; admins still see them.
    expect(pub0.listings).not.toHaveProperty("contactRevealsPerVisitorPerHour");
    expect(pub0.listings).not.toHaveProperty("contactRevealsPerListingPerHour");
    expect(JSON.stringify(pub0)).not.toContain("contactReveals");
    expect((await request(app).get("/api/admin/platform-rules").set("Authorization", adminAuth)).status).toBe(403);
    const adm = (await request(app).get("/api/admin/platform-rules").set("Authorization", superAuth)).body;
    expect(adm.defaults).toEqual(RULE_DEFAULTS);
    expect(adm.rules.listings.contactRevealsPerVisitorPerHour).toBe(30);

    const bad = clone();
    bad.bnb.timing.hostAnswerHours = 0; // a deadline: at least 1
    expect((await request(app).put("/api/admin/platform-rules").set("Authorization", superAuth).send({ rules: bad, reason: "Bad" })).status).toBe(400);
    const noReason = clone();
    expect((await request(app).put("/api/admin/platform-rules").set("Authorization", superAuth).send({ rules: noReason, reason: "" })).status).toBe(400);

    const res = await setRules((r) => {
      r.bnb.timing.refundAutoConfirmDays = 0; // a delay: 0 allowed
      r.bnb.timing.hostAnswerHours = 2;
    }, "Faster answers");
    expect(res.body.changed.sort()).toEqual(["bnb.timing.hostAnswerHours", "bnb.timing.refundAutoConfirmDays"]);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "PLATFORM_RULES_UPDATED" } });
    expect(audit.metadata).toMatchObject({ reason: "Faster answers", changes: { "bnb.timing.hostAnswerHours": [6, 2], "bnb.timing.refundAutoConfirmDays": [7, 0] } });
    expect((await request(app).get("/api/settings/public")).body.bnb.timing.hostAnswerHours).toBe(2);
  });

  it("the generic platform-settings save can never change a rule (only Rules and limits can)", async () => {
    await setRules((r) => (r.coupons.priceFloorKes = 3));
    const res = await request(app).put("/api/admin/settings").set("Authorization", superAuth).send({ config: { coupons: { priceFloorKes: 99 }, listings: { rentMinKes: 1 }, bnb: { timing: { hostAnswerHours: 99 } }, other: 1 } });
    expect(res.status).toBeLessThan(300);
    invalidateRules();
    const pub = (await request(app).get("/api/settings/public")).body;
    expect(pub.coupons.priceFloorKes).toBe(3);
    expect(pub.listings.rentMinKes).toBe(1000);
    expect(pub.bnb.timing.hostAnswerHours).toBe(6);
  });

  it("BnB on/off settings and the rules live side by side (saving one keeps the other)", async () => {
    await setRules((r) => (r.bnb.timing.maxPendingRequests = 2));
    expect((await request(app).put("/api/admin/bnb/settings").set("Authorization", superAuth).send({ enabled: true, hostCancellationReview: { count: 4, days: 30 } })).status).toBe(200);
    invalidateRules();
    expect((await request(app).get("/api/settings/public")).body.bnb.timing.maxPendingRequests).toBe(2);
  });
});

describe("each BnB setting is used by the server", () => {
  it("host answer window: new requests get it; an in-flight request keeps its original deadline", async () => {
    const before = await book(20, 22);
    near(before.holdExpiresAt, 6 * H);
    await setRules((r) => (r.bnb.timing.hostAnswerHours = 2));
    const after = await book(30, 32);
    near(after.holdExpiresAt, 2 * H);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: before.id } })).holdExpiresAt?.getTime()).toBe(before.holdExpiresAt?.getTime());
  });

  it("guest payment window and host confirmation window", async () => {
    await setRules((r) => {
      r.bnb.timing.paymentHours = 3;
      r.bnb.timing.hostConfirmHours = 9;
    });
    const r = await book();
    await engine.accept(hostId, r.id, "PAY_NOW");
    await legacyPayNow(r.id);
    near((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).paymentDueAt, 3 * H);
    await engine.submitPayment(guestId, r.id, "QWE123RTY9");
    near((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).hostConfirmDueAt, 9 * H);
  });

  it("refund auto-confirm 0 days → recorded as received on the next run; a refund started under 7 days keeps 7", async () => {
    const old = await book(20, 22);
    await engine.accept(hostId, old.id, "PAY_NOW");
    await legacyPayNow(old.id);
    await engine.submitPayment(guestId, old.id, "QWE123RTY9");
    await engine.declinePayment(hostId, old.id, "REVOLD0001");
    await setRules((r) => (r.bnb.timing.refundAutoConfirmDays = 0));
    const now = await book(30, 32);
    await engine.accept(hostId, now.id, "PAY_NOW");
    await legacyPayNow(now.id);
    await engine.submitPayment(guestId, now.id, "QWE123RTY8");
    await engine.declinePayment(hostId, now.id, "REVNEW0001");
    expect((await runBnbTimers(new Date(Date.now() + 1000))).refundsAutoConfirmed).toBe(1);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: now.id } })).status).toBe("REFUNDED");
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("CANCELLATION_REFUND_PENDING");
  });

  it("payment-outcome 0 days → unconfirmed at once after completion", async () => {
    await setRules((r) => (r.bnb.timing.paymentOutcomeDays = 0));
    const r = await prisma.reservation.create({
      data: {
        code: "CS-PRTEST1", listingId, guestId, hostId, checkIn: toDate(day(-3)), checkOut: toDate(day(-1)), nights: 2, guests: 1, status: "CONFIRMED", paymentMode: "PAY_ON_ARRIVAL",
        nightlyPriceKes: 1000, subtotalKes: 2000, feesKes: 0, discountsKes: 0, totalKes: 2000, cancellationPolicy: "FLEXIBLE", checkInTime: "10:00", checkOutTime: "10:00", idempotencyKey: "pr-outcome",
      },
    });
    const s = await runBnbTimers(new Date(Date.now() + 1000));
    expect(s.completed, JSON.stringify(s)).toBe(1);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).paymentOutcomeDueAt).toBeTruthy();
    expect(s.outcomesAuto).toBe(1); // 0 days: the same run that completes the stay records the outcome
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).paymentOutcome).toBe("PAYMENT_UNCONFIRMED_BY_HOST");
  });

  it("max pending requests per guest", async () => {
    await setRules((r) => (r.bnb.timing.maxPendingRequests = 1));
    await book(20, 22);
    await expect(book(30, 32)).rejects.toMatchObject({ code: "TOO_MANY_PENDING_REQUESTS", message: expect.stringContaining("at most 1 ") });
  });

  it("cancellation thresholds: new bookings use the current terms; a booking keeps the terms of its request", async () => {
    const before = await book(10, 12); // FLEXIBLE 24 h → full refund 10 days ahead
    await setRules((r) => {
      r.bnb.policies.FLEXIBLE.fullRefundHours = 30 * 24;
      r.bnb.policies.FLEXIBLE.laterRefundPercent = 25;
    });
    const after = await book(14, 16);
    expect((await engine.guestCancellationQuote(guestId, before.id)).refundIfPaidKes).toBe(2000);
    expect((await engine.guestCancellationQuote(guestId, after.id)).refundIfPaidKes).toBe(500); // 25% of 2,000
  });
});

describe("listing, coupon and contact figures", () => {
  it("rent range, description minimum and bedroom ranges come from the settings", async () => {
    const unit = { type: "Apartment", bedrooms: 12, bathrooms: 2, rent: 500 };
    const codes = () => listingQualityProblems({ description: "Short text, twenty chars", units: [unit], images: [{ url: "/u.png" }] }).map((p) => p.code);
    expect(codes()).toEqual(expect.arrayContaining(["DESCRIPTION_TOO_SHORT", "BEDROOMS_INCONSISTENT", "RENT_OUT_OF_RANGE"]));
    await setRules((r) => {
      r.listings.rentMinKes = 100;
      r.listings.descriptionMinChars = 10;
      r.listings.bedrooms.RESIDENTIAL = { min: 1, max: 12 };
    });
    expect(codes()).toEqual([]);
  });

  it("coupon floor", async () => {
    expect(priceWithCoupon(100, { percentOff: 100, amountOff: null }).payableKes).toBe(1);
    await setRules((r) => (r.coupons.priceFloorKes = 5));
    expect(priceWithCoupon(100, { percentOff: 100, amountOff: null }).payableKes).toBe(5);
  });

  it("contact reveals per visitor per hour", async () => {
    await prisma.user.update({ where: { id: hostId }, data: { phone: "254711222333" } });
    const other = await prisma.stayListing.create({ data: { hostId, slug: `pr-o-${seq++}`, title: "Other", status: "PUBLISHED", nightlyPriceKes: 1000, maxGuests: 2, county: "Nairobi" } });
    await setRules((r) => (r.listings.contactRevealsPerVisitorPerHour = 1));
    const reveal = (id: string) => request(app).post(`/api/stays/${id}/contact-reveal`).set("X-Forwarded-For", "10.55.0.1").send({});
    expect((await reveal(listingId)).status).toBe(200);
    expect((await reveal(other.id)).body.error.code).toBe("RATE_LIMITED");
  });
});
