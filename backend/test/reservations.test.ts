// W3-7 (A-49 §17.4–§17.8): the reservation engine — flows, compare-and-set races, idempotency, ledger release.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { legacyPayNow } from "./support/legacy";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
type U = { id: string; auth: string };
let host: U, guest: U, guest2: U, stranger: U;
let listingId: string;
let seq = 0;
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
const key = () => `k-${Date.now()}-${seq++}-abcdefgh`;
const mk = async (email: string, role: "LISTER" | "RENTER", phone: string | null = `2547${String(10000000 + seq++).slice(-8)}`) => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role, phone } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const req = (u: U, body: object, k = key()) => request(app).post("/api/reservations").set("Authorization", u.auth).set("Idempotency-Key", k).send(body);
const hostDo = (id: string, action: string, body: object = {}) => request(app).post(`/api/host/reservations/${id}/${action}`).set("Authorization", host.auth).send(body);
const guestDo = (u: U, id: string, action: string, body: object = {}) => request(app).post(`/api/reservations/${id}/${action}`).set("Authorization", u.auth).send(body);
const book = (u: U = guest, a = 10, b = 12, extra: object = {}) => req(u, { listingId, checkIn: day(a), checkOut: day(b), guests: 2, ...extra });
const status = async (id: string) => (await prisma.reservation.findUniqueOrThrow({ where: { id } })).status;
const activeEntries = () => prisma.stayCalendarEntry.count({ where: { listingId, active: true } });

beforeEach(async () => {
  await truncateAll();
  host = await mk("h@rv.cribspot.test", "LISTER");
  guest = await mk("g@rv.cribspot.test", "RENTER");
  guest2 = await mk("g2@rv.cribspot.test", "RENTER");
  stranger = await mk("s@rv.cribspot.test", "RENTER");
  const s = await prisma.stayListing.create({
    data: {
      hostId: host.id, slug: "rv-1", title: "Cottage", description: "A quiet garden cottage with a kitchenette and parking.", county: "Nairobi", area: "Karen",
      nightlyPriceKes: 5000, maxGuests: 3, status: "PUBLISHED", publishedAt: new Date(), cancellationPolicy: "MODERATE", estate: "Hidden Estate", checkInDetails: "Gate code 4321",
      charges: { create: [{ label: "Cleaning", kind: "FEE", amountKes: 1000 }] }, photos: { create: [{ url: "/uploads/stays/x/a.png" }] },
    },
  });
  listingId = s.id;
  await prisma.hostPaymentMethod.create({ data: { hostId: host.id, type: "MPESA_TILL", tillNumber: "123456" } });
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("request", () => {
  it("holds the dates with a server-side price; the profile, pending-limit and overlap rules apply", async () => {
    const r = await book();
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: "REQUESTED", nights: 2, price: { totalKes: 11000 } });
    expect(r.body.code).toMatch(/^CS-[A-Z2-9]{6}$/);
    expect(r.body.privateDetails).toBeNull();
    expect(await activeEntries()).toBe(1);
    expect((await book(guest2, 11, 13)).body.error.code).toBe("DATES_UNAVAILABLE");
    expect((await book(guest2, 12, 14)).status).toBe(201); // checkout day re-bookable
    const noPhone = await mk("np@rv.cribspot.test", "RENTER", null);
    expect((await book(noPhone, 20, 21)).body.error.code).toBe("PROFILE_INCOMPLETE");
    expect((await book(host, 20, 21)).body.error.code).toBe("OWN_LISTING");
    expect((await book(guest, 30, 31, { guests: 9 })).body.error.code).toBe("TOO_MANY_GUESTS");
    expect((await request(app).post("/api/reservations").set("Authorization", guest.auth).send({ listingId, checkIn: day(40), checkOut: day(41), guests: 1 })).body.error.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
    for (let i = 0; i < 5; i++) expect((await book(guest, 50 + i * 2, 51 + i * 2)).status).toBe(201);
    expect((await book(guest, 70, 71)).body.error.code).toBe("TOO_MANY_PENDING_REQUESTS");
  });

  it("the same Idempotency-Key twice (even in parallel) → one reservation", async () => {
    const k = key();
    const body = { listingId, checkIn: day(10), checkOut: day(12), guests: 2 };
    const [a, b] = await Promise.all([req(guest, body, k), req(guest, body, k)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await prisma.reservation.count()).toBe(1);
  });

  it("guests racing for the same dates → exactly one hold, never a deadlock (5 rounds)", async () => {
    for (let i = 0; i < 5; i++) {
      const r = await Promise.all([book(guest, 10 + i * 3, 12 + i * 3), book(guest2, 11 + i * 3, 13 + i * 3), book(stranger, 11 + i * 3, 12 + i * 3)]);
      expect(r.map((x) => x.status).sort(), `round ${i}`).toEqual([201, 409, 409]);
    }
    expect(await activeEntries()).toBe(5);
  });
});

describe("pay now", () => {
  it("accept → payment instructions → reference → host confirms → address revealed", async () => {
    const r = (await book()).body;
    expect((await request(app).get(`/api/reservations/${r.id}/payment-instructions`).set("Authorization", guest.auth)).status).toBe(409);
    expect((await hostDo(r.id, "accept", { paymentMode: "PAY_NOW" })).body.status).toBe("AWAITING_PAYMENT");
    await legacyPayNow(r.id);
    const pi = await request(app).get(`/api/reservations/${r.id}/payment-instructions`).set("Authorization", guest.auth);
    expect(pi.body.methods[0].tillNumber).toBe("123456");
    expect((await guestDo(guest, r.id, "payment-submitted", { reference: "QWE123RTY9" })).body.status).toBe("PAYMENT_SUBMITTED");
    const hostView = await request(app).get(`/api/host/reservations/${r.id}`).set("Authorization", host.auth);
    expect(hostView.body.paymentReference).toBe("QWE123RTY9");
    expect((await hostDo(r.id, "confirm-payment")).body.status).toBe("CONFIRMED");
    const g = await request(app).get(`/api/reservations/${r.id}`).set("Authorization", guest.auth);
    expect(g.body.privateDetails.estate).toBe("Hidden Estate");
    expect((await request(app).get(`/api/reservations/${r.id}`).set("Authorization", stranger.auth)).status).toBe(404);
    expect(await activeEntries()).toBe(1);
  });

  it("host declines after payment with a reversal → dates freed at once → guest confirms the refund", async () => {
    const r = (await book()).body;
    await hostDo(r.id, "accept", { paymentMode: "PAY_NOW" });
    await legacyPayNow(r.id);
    await guestDo(guest, r.id, "payment-submitted", { reference: "QWE123RTY9" });
    const d = await hostDo(r.id, "decline-payment", { reversalReference: "REV123456" });
    expect(d.body.status).toBe("CANCELLATION_REFUND_PENDING");
    expect(d.body.cancellation.refundEntitledKes).toBe(11000);
    expect(await activeEntries()).toBe(0);
    expect((await book(guest2)).status).toBe(201); // released dates re-bookable
    expect((await guestDo(guest, r.id, "refund-confirmation", { received: true })).body.status).toBe("REFUNDED");
  });

  it("refund not received → DISPUTED with a dispute record", async () => {
    const r = (await book()).body;
    await hostDo(r.id, "accept", { paymentMode: "PAY_NOW" });
    await legacyPayNow(r.id);
    await guestDo(guest, r.id, "payment-submitted", { reference: "QWE123RTY9" });
    await hostDo(r.id, "decline-payment", { reversalReference: "REV123456" });
    expect((await guestDo(guest, r.id, "refund-confirmation", { received: false })).status).toBe(400);
    expect((await guestDo(guest, r.id, "refund-confirmation", { received: false, statement: "Nothing arrived on my M-PESA." })).body.status).toBe("DISPUTED");
    expect(await prisma.stayDispute.count({ where: { reservationId: r.id, status: "OPEN" } })).toBe(1);
  });

  it("W6: PAY_NOW is collected by CribSpot — no host payment method needed; the legacy reference path is closed for it", async () => {
    await prisma.hostPaymentMethod.deleteMany();
    const r = (await book()).body;
    const a = await hostDo(r.id, "accept", { paymentMode: "PAY_NOW" });
    expect(a.body.status).toBe("AWAITING_PAYMENT");
    expect(a.body.payNow).toMatchObject({ collectedViaCribSpot: true, totalKes: 11000, feeKes: 440, hostNetKes: 10560 });
    expect((await guestDo(guest, r.id, "payment-submitted", { reference: "QWE123RTY9" })).body.error.code).toBe("PAY_WITH_MPESA");
    expect((await request(app).get(`/api/reservations/${r.id}/payment-instructions`).set("Authorization", guest.auth)).body.error.code).toBe("PAID_THROUGH_CRIBSPOT");
  });
});

describe("decline, guest withdrawal and cancellations", () => {
  it("decline and withdrawal free the dates", async () => {
    const a = (await book()).body;
    expect((await hostDo(a.id, "decline", { reason: "Family visiting" })).body.status).toBe("DECLINED");
    const b = (await book(guest2)).body;
    expect((await guestDo(guest2, b.id, "cancel", {})).body.status).toBe("CANCELLED_BY_GUEST");
    expect(await activeEntries()).toBe(0);
  });

  it("cancelling a confirmed booking asks the questions; the refund follows the policy snapshot", async () => {
    // MODERATE: full refund 5+ days before check-in; check-in in 10 days.
    const r = (await book()).body;
    await hostDo(r.id, "accept", { paymentMode: "PAY_NOW" });
    await legacyPayNow(r.id);
    await guestDo(guest, r.id, "payment-submitted", { reference: "QWE123RTY9" });
    await hostDo(r.id, "confirm-payment");
    expect((await guestDo(guest, r.id, "cancel", {})).body.error.code).toBe("ANSWER_REQUIRED");
    expect((await guestDo(guest, r.id, "cancel", { wasPaid: true })).body.error.code).toBe("ANSWER_REQUIRED");
    const c = await guestDo(guest, r.id, "cancel", { wasPaid: true, guestExpectsReversal: true });
    expect(c.body.status).toBe("CANCELLATION_REFUND_PENDING");
    expect(c.body.cancellation.refundEntitledKes).toBe(11000);
    expect((await hostDo(r.id, "record-reversal", { reversalReference: "REV999999" })).body.cancellation.reversalReference).toBe("REV999999");
    expect(engine.refundEntitlement("MODERATE", 10000, toDate(day(2)), "10:00", "GUEST")).toBe(0);
    expect(engine.refundEntitlement("FIRM", 10000, toDate(day(5)), "10:00", "GUEST")).toBe(5000);
    expect(engine.refundEntitlement("FLEXIBLE", 10000, toDate(day(2)), "10:00", "GUEST")).toBe(10000);
  });

  it("host cancellation of a pay-on-arrival booking needs a reason; OTHER needs text", async () => {
    const r = (await book()).body;
    await hostDo(r.id, "accept", { paymentMode: "PAY_ON_ARRIVAL" });
    expect((await hostDo(r.id, "cancel", { wasPaid: false })).body.error.code).toBe("REASON_REQUIRED");
    expect((await hostDo(r.id, "cancel", { wasPaid: false, reasonCode: "OTHER" })).body.error.code).toBe("REASON_REQUIRED");
    const c = await hostDo(r.id, "cancel", { wasPaid: false, reasonCode: "PROPERTY_UNAVAILABLE" });
    expect(c.body.status).toBe("CANCELLED_BY_HOST");
    expect(await prisma.reservationEvent.count({ where: { reservationId: r.id, type: "CANCELLED" } })).toBe(1);
  });
});

describe("compare-and-set races (binding)", () => {
  it("accept vs expire at the same moment → exactly one wins", async () => {
    for (let i = 0; i < 5; i++) {
      const r = (await book(guest, 10 + i * 3, 11 + i * 3)).body;
      const later = new Date(Date.now() + 7 * 3_600_000);
      const [acc, exp] = await Promise.allSettled([engine.accept(host.id, r.id, "PAY_ON_ARRIVAL"), engine.expire(r.id, later)]);
      const accepted = acc.status === "fulfilled";
      const expired = exp.status === "fulfilled" && exp.value === true;
      expect(Number(accepted) + Number(expired), `round ${i}`).toBe(1);
      expect(await prisma.reservationEvent.count({ where: { reservationId: r.id, type: { in: ["ACCEPTED", "EXPIRED"] } } })).toBe(1);
      expect(await status(r.id)).toBe(accepted ? "CONFIRMED" : "EXPIRED");
    }
  });

  it("accept vs decline in parallel → one transition", async () => {
    const r = (await book()).body;
    const out = await Promise.all([hostDo(r.id, "accept", { paymentMode: "PAY_AT_CHECKOUT" }), hostDo(r.id, "decline", {})]);
    expect(out.map((o) => o.status).sort()).toEqual([200, 409]);
  });
});

describe("no-show, completion and disputes", () => {
  it("completion after the checkout date-time; pay on arrival asks 'did the guest pay?'", async () => {
    const r = (await book(guest, 0, 1)).body;
    await hostDo(r.id, "accept", { paymentMode: "PAY_ON_ARRIVAL" });
    expect(await engine.complete(r.id, new Date())).toBe(false);
    expect(await engine.complete(r.id, new Date(Date.now() + 3 * 86_400_000))).toBe(true);
    expect(await status(r.id)).toBe("COMPLETED");
    expect((await hostDo(r.id, "payment-outcome", { paid: true })).body.paymentOutcome).toBe("PAID");
    expect((await hostDo(r.id, "payment-outcome", { paid: true })).body.error.code).toBe("OUTCOME_NOT_NEEDED");
    expect((await hostDo(r.id, "disputes", { statement: "The guest damaged the door." })).body.status).toBe("DISPUTED");
  });

  it("no-show only during the stay", async () => {
    const future = (await book(guest, 20, 22)).body;
    await hostDo(future.id, "accept", { paymentMode: "PAY_ON_ARRIVAL" });
    expect((await hostDo(future.id, "no-show")).body.error.code).toBe("NOT_DURING_STAY");
    const now = (await book(guest2, 0, 2)).body;
    await hostDo(now.id, "accept", { paymentMode: "PAY_ON_ARRIVAL" });
    expect((await hostDo(now.id, "no-show")).body.status).toBe("NO_SHOW");
  });
});

describe("cancellation quote (W4-B9, U-9)", () => {
  it("returns the refund due under the policy snapshot, only to the booking's guest, without changing anything", async () => {
    const far = (await book(guest, 10, 12)).body; // MODERATE, 10 days ahead → full refund (11,000)
    const q = await request(app).get(`/api/reservations/${far.id}/cancellation-quote`).set("Authorization", guest.auth);
    expect(q.status).toBe(200);
    expect(q.body).toEqual({ policy: "MODERATE", totalKes: 11000, refundIfPaidKes: 11000 });
    expect(await status(far.id)).toBe("REQUESTED");
    const near = (await book(guest2, 2, 3)).body; // 2 days ahead → under 5 days, MODERATE → nothing
    expect((await request(app).get(`/api/reservations/${near.id}/cancellation-quote`).set("Authorization", guest2.auth)).body.refundIfPaidKes).toBe(0);
    expect((await request(app).get(`/api/reservations/${far.id}/cancellation-quote`).set("Authorization", stranger.auth)).status).toBe(404);
    await guestDo(guest, far.id, "cancel", { reasonCode: "CHANGE_OF_PLANS" });
    expect((await request(app).get(`/api/reservations/${far.id}/cancellation-quote`).set("Authorization", guest.auth)).status).toBe(409);
  });
});
