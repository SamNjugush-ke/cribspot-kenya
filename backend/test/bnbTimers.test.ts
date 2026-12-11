// W3-8 (A-49 §17.4–§17.7): the BnB timers job — every rule, and idempotent re-runs.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import * as engine from "../src/modules/stays/reservation.service";
import { bnbTimersTick, runBnbTimers } from "../src/modules/stays/timers";
import { env } from "../src/config/env";
import { hostsNotTakingBookings } from "../src/modules/stays/hostStatus";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { legacyPayNow } from "./support/legacy";
import { prisma, truncateAll } from "./support/db";

let hostId: string, guestId: string, listingId: string;
let seq = 0;
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
const H = 3_600_000;
const request = async (a: number, b: number) => (await engine.requestStay(guestId, `timer-key-${seq++}-abcdefgh`, { listingId, checkIn: day(a), checkOut: day(b), guests: 1 })).reservation;
const get = (id: string) => prisma.reservation.findUniqueOrThrow({ where: { id } });
const free = async (a: number, b: number) => (await prisma.stayCalendarEntry.count({ where: { listingId, active: true, startDate: { lt: toDate(day(b)) }, endDate: { gt: toDate(day(a)) } } })) === 0;

beforeEach(async () => {
  await truncateAll();
  hostId = (await prisma.user.create({ data: { name: "H", email: "h@tm.cribspot.test", password: "x", role: "LISTER" } })).id;
  guestId = (await prisma.user.create({ data: { name: "G", email: "g@tm.cribspot.test", password: "x", role: "RENTER", phone: "254700000001" } })).id;
  listingId = (await prisma.stayListing.create({ data: { hostId, slug: "tm", title: "Timer stay", status: "PUBLISHED", nightlyPriceKes: 1000, maxGuests: 2, cancellationPolicy: "FLEXIBLE" } })).id;
  await prisma.hostPaymentMethod.create({ data: { hostId, type: "MPESA_TILL", tillNumber: "123456" } });
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("BnB timers", () => {
  it("6 h: unanswered requests and unpaid acceptances expire and free the dates; both are notified; a re-run does nothing", async () => {
    const a = await request(5, 7);
    const b = await request(10, 12);
    await engine.accept(hostId, b.id, "PAY_NOW");
    await legacyPayNow(b.id);
    const young = await request(20, 21);
    const s = await runBnbTimers(new Date(Date.now() + 6 * H + 60_000));
    expect(s.expired).toBe(3);
    expect((await get(a.id)).status).toBe("EXPIRED");
    expect((await get(b.id)).status).toBe("EXPIRED");
    expect(await free(5, 12)).toBe(true);
    expect(await prisma.notificationOutbox.count({ where: { dedupeKey: { startsWith: `res:${a.id}:expired:` } } })).toBe(4); // guest + host, in-app + email
    expect(young.id).toBeTruthy();
    const again = await runBnbTimers(new Date(Date.now() + 6 * H + 60_000));
    expect(again).toMatchObject({ expired: 0, refundsAutoConfirmed: 0, completed: 0 });
    expect((await runBnbTimers()).expired).toBe(0);
  });

  it("an overdue payment confirmation never frees the dates; the host is not taking bookings and is told once", async () => {
    const r = await request(5, 7);
    await engine.accept(hostId, r.id, "PAY_NOW");
    await legacyPayNow(r.id);
    await engine.submitPayment(guestId, r.id, "QWE123RTY9");
    await prisma.reservation.update({ where: { id: r.id }, data: { hostConfirmDueAt: new Date(Date.now() - 60_000) } });
    const s = await runBnbTimers();
    expect(s.overdueNotified).toBe(1);
    expect((await get(r.id)).status).toBe("PAYMENT_SUBMITTED");
    expect(await free(5, 7)).toBe(false);
    expect((await hostsNotTakingBookings([hostId])).has(hostId)).toBe(true);
    expect((await runBnbTimers()).overdueNotified).toBe(0);
    await engine.confirmPayment(hostId, r.id);
    expect((await hostsNotTakingBookings([hostId])).has(hostId)).toBe(false);
  });

  it("refunds auto-confirm after 7 days; completion after checkout; 'did the guest pay?' auto after 7 days", async () => {
    const paid = await request(5, 7);
    await engine.accept(hostId, paid.id, "PAY_NOW");
    await legacyPayNow(paid.id);
    await engine.submitPayment(guestId, paid.id, "QWE123RTY9");
    await engine.declinePayment(hostId, paid.id, "REV1234567");
    await prisma.reservation.update({ where: { id: paid.id }, data: { refundPendingSince: new Date(Date.now() - 8 * 24 * H), refundAutoConfirmAt: new Date(Date.now() - 24 * H) } });
    const stay = await request(0, 1);
    await engine.accept(hostId, stay.id, "PAY_AT_CHECKOUT");
    const s = await runBnbTimers(new Date(Date.now() + 2 * 24 * H));
    expect(s.refundsAutoConfirmed).toBe(1);
    expect((await get(paid.id))).toMatchObject({ status: "REFUNDED", cancelledBy: "HOST", cancelFinalStatus: "CANCELLED_BY_HOST", refundAutoConfirmed: true });
    expect(s.completed).toBe(1);
    expect((await get(stay.id)).status).toBe("COMPLETED");
    await prisma.reservation.update({ where: { id: stay.id }, data: { completedAt: new Date(Date.now() - 8 * 24 * H), paymentOutcomeDueAt: new Date(Date.now() - 24 * H) } });
    expect((await runBnbTimers()).outcomesAuto).toBe(1);
    expect((await get(stay.id)).paymentOutcome).toBe("PAYMENT_UNCONFIRMED_BY_HOST");
    expect((await runBnbTimers()).outcomesAuto).toBe(0);
  });

  it("host-side cancellations reaching the threshold flag the host for admin review, once", async () => {
    await prisma.systemSetting.create({ data: { brandName: "C", supportEmail: "s@x.test", config: { bnb: { hostCancellationReview: { count: 2, days: 90 } } } } });
    for (const [a, b] of [[5, 6], [8, 9]]) {
      const r = await request(a, b);
      await engine.accept(hostId, r.id, "PAY_ON_ARRIVAL");
      await engine.cancel("HOST", hostId, r.id, { wasPaid: false, reasonCode: "EMERGENCY" });
    }
    expect((await runBnbTimers()).hostsFlagged).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: hostId } })).hostReviewFlaggedAt).not.toBeNull();
    expect((await runBnbTimers()).hostsFlagged).toBe(0);
  });

  it("H-032: with BnB switched off, the scheduled tick still expires an overdue request and sends its notifications", async () => {
    const r = await request(5, 7);
    const original = env.FEATURE_BNB;
    try {
      env.FEATURE_BNB = undefined;
      await prisma.systemSetting.create({ data: { brandName: "C", supportEmail: "s@x.test", config: { bnb: { enabled: false } } } });
      const s = await bnbTimersTick(new Date(Date.now() + 6 * H + 60_000));
      expect(s.expired).toBe(1);
      expect((await get(r.id)).status).toBe("EXPIRED");
      expect(await free(5, 7)).toBe(true);
      expect(s.notificationsSent).toBeGreaterThanOrEqual(4);
      expect(await prisma.notificationOutbox.count({ where: { dedupeKey: { startsWith: `res:${r.id}:expired:` }, status: "SENT" } })).toBe(4);
    } finally {
      env.FEATURE_BNB = original;
    }
  });
});
