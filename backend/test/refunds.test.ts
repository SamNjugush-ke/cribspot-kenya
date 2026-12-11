// W5 CF-1 (A-53): every refund path ends in REFUNDED — guest confirmation or the 7-day auto-confirm — and the
// guest is asked "Yes, I received it / No, it has not arrived" (with the reference) on every path.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { runBnbTimers } from "../src/modules/stays/timers";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { legacyPayNow } from "./support/legacy";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
type U = { id: string; auth: string };
let admin: U, host: U, guest: U;
let listingId: string;
let seq = 0;
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
const mk = async (email: string, role: "ADMIN" | "LISTER" | "RENTER") => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role, phone: `2547${String(10000000 + seq++).slice(-8)}` } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const post = (u: U, p: string, b: object = {}) => request(app).post(p).set("Authorization", u.auth).send(b);
const guestView = async (id: string) => (await request(app).get(`/api/reservations/${id}`).set("Authorization", guest.auth)).body;
const guestNotes = () => prisma.notificationOutbox.findMany({ where: { userId: guest.id }, orderBy: { createdAt: "asc" } });

/** A PAY_NOW booking the host has confirmed (the guest paid). */
async function paidAndConfirmed(a = 20, b = 22) {
  const { reservation: r } = await engine.requestStay(guest.id, `rf-${seq++}-abcdefghijkl`, { listingId, checkIn: day(a), checkOut: day(b), guests: 1 });
  await engine.accept(host.id, r.id, "PAY_NOW");
  await legacyPayNow(r.id);
  await engine.submitPayment(guest.id, r.id, "QWE123RTY9");
  return r;
}

beforeEach(async () => {
  await truncateAll();
  admin = await mk("a@rf.cribspot.test", "ADMIN");
  host = await mk("h@rf.cribspot.test", "LISTER");
  guest = await mk("g@rf.cribspot.test", "RENTER");
  listingId = (await prisma.stayListing.create({ data: { hostId: host.id, slug: "rf", title: "Refund stay", status: "PUBLISHED", nightlyPriceKes: 4000, maxGuests: 2, county: "Nairobi", cancellationPolicy: "FLEXIBLE" } })).id;
  await prisma.hostPaymentMethod.create({ data: { hostId: host.id, type: "MPESA_TILL", tillNumber: "123456" } });
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  await prisma.$disconnect();
});

/** The guest sees the reference, can answer, and "Yes" ends in REFUNDED (who cancelled kept); the host is told. */
async function guestConfirms(id: string, reference: string, cancelledBy: string, finalStatus: string) {
  const v = await guestView(id);
  expect(v.status).toBe("CANCELLATION_REFUND_PENDING");
  expect(v.cancellation.reversalReference).toBe(reference);
  const note = (await guestNotes()).map((n) => n.body).find((b) => b.includes(reference));
  expect(note, "guest notification carries the reference and the question").toMatch(/Yes, I received it/);
  const done = await post(guest, `/api/reservations/${id}/refund-confirmation`, { received: true });
  expect(done.status).toBe(200);
  expect(done.body.status).toBe("REFUNDED");
  expect(done.body.cancellation).toMatchObject({ by: cancelledBy, reversalReference: reference, refundAutoConfirmed: false });
  expect(done.body.cancellation.refundConfirmedAt).toBeTruthy();
  expect((await prisma.reservation.findUniqueOrThrow({ where: { id } })).cancelFinalStatus).toBe(finalStatus);
  expect(await prisma.notificationOutbox.count({ where: { userId: host.id, dedupeKey: { contains: "refund-confirmed" } } })).toBeGreaterThan(0);
}

describe("every refund path ends in REFUNDED", () => {
  it("guest cancels after paying → host records the reversal → guest confirms", async () => {
    const r = await paidAndConfirmed();
    await engine.confirmPayment(host.id, r.id);
    const c = await post(guest, `/api/reservations/${r.id}/cancel`, { wasPaid: true, guestExpectsReversal: true });
    expect(c.body.status).toBe("CANCELLATION_REFUND_PENDING");
    // Before the host records the reference there is nothing to confirm.
    expect((await post(guest, `/api/reservations/${r.id}/refund-confirmation`, { received: true })).body.error.code).toBe("REFUND_NOT_SENT");
    await post(host, `/api/host/reservations/${r.id}/record-reversal`, { reversalReference: "REVGUEST01" });
    await guestConfirms(r.id, "REVGUEST01", "GUEST", "CANCELLED_BY_GUEST");
  });

  it("host cancels a confirmed paid booking → guest confirms", async () => {
    const r = await paidAndConfirmed();
    await engine.confirmPayment(host.id, r.id);
    const c = await post(host, `/api/host/reservations/${r.id}/cancel`, { wasPaid: true, guestExpectsReversal: true, reversalReference: "REVHOST001", reasonCode: "EMERGENCY" });
    expect(c.body.status).toBe("CANCELLATION_REFUND_PENDING");
    await guestConfirms(r.id, "REVHOST001", "HOST", "CANCELLED_BY_HOST");
  });

  it("host declines a payment with a reversal → guest confirms", async () => {
    const r = await paidAndConfirmed();
    await post(host, `/api/host/reservations/${r.id}/decline-payment`, { reversalReference: "REVDECL001" });
    await guestConfirms(r.id, "REVDECL001", "HOST", "CANCELLED_BY_HOST");
  });

  it("admin cancels with a refund already sent → guest confirms", async () => {
    const r = await paidAndConfirmed();
    await engine.confirmPayment(host.id, r.id);
    const c = await post(admin, `/api/admin/reservations/${r.id}/cancel`, { reason: "Listing unsafe", refund: { amountKes: 8000, reversalReference: "REVADM0001" } });
    expect(c.status).toBe(200);
    expect(c.body.status).toBe("CANCELLATION_REFUND_PENDING");
    expect(await prisma.stayCalendarEntry.count({ where: { reservationId: r.id, active: true } })).toBe(0);
    await guestConfirms(r.id, "REVADM0001", "ADMIN", "CANCELLED_BY_ADMIN");
  });

  it("admin cancels with a refund not yet sent → host records it → guest confirms", async () => {
    const r = await paidAndConfirmed();
    await engine.confirmPayment(host.id, r.id);
    await post(admin, `/api/admin/reservations/${r.id}/cancel`, { reason: "Host asked us", refund: { amountKes: 8000 } });
    expect((await prisma.notificationOutbox.findMany({ where: { userId: host.id } })).some((n) => n.title.includes("send the refund"))).toBe(true);
    await post(host, `/api/host/reservations/${r.id}/record-reversal`, { reversalReference: "REVADM0002" });
    await guestConfirms(r.id, "REVADM0002", "ADMIN", "CANCELLED_BY_ADMIN");
  });

  it("admin decides a dispute with a refund → guest confirms; refund only with CANCELLED_BY_ADMIN", async () => {
    const r = await paidAndConfirmed();
    await engine.confirmPayment(host.id, r.id);
    await engine.openDispute("GUEST", guest.id, r.id, "The place was not as described at all.");
    const d = await prisma.stayDispute.findFirstOrThrow({ where: { reservationId: r.id } });
    expect((await post(admin, `/api/admin/stay-disputes/${d.id}/decide`, { outcome: "RESTORE", note: "Restore it please", refund: { amountKes: 100 } })).status).toBe(400);
    const ok = await post(admin, `/api/admin/stay-disputes/${d.id}/decide`, { outcome: "CANCELLED_BY_ADMIN", note: "Refund the guest", refund: { amountKes: 8000, reversalReference: "REVDSP0001" } });
    expect(ok.status).toBe(200);
    await guestConfirms(r.id, "REVDSP0001", "ADMIN", "CANCELLED_BY_ADMIN");
  });

  it("an admin cancellation without a refund is unchanged (CANCELLED_BY_ADMIN)", async () => {
    const r = await paidAndConfirmed();
    expect((await post(admin, `/api/admin/reservations/${r.id}/cancel`, { reason: "Not paid in the end" })).body.status).toBe("CANCELLED_BY_ADMIN");
  });

  it("no answer for 7 days → REFUNDED automatically (fake clock); a REFUNDED booking cannot be cancelled again", async () => {
    const r = await paidAndConfirmed();
    await post(host, `/api/host/reservations/${r.id}/decline-payment`, { reversalReference: "REVAUTO001" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 6 * 24 * 3_600_000));
    expect((await runBnbTimers()).refundsAutoConfirmed).toBe(0);
    vi.setSystemTime(new Date(Date.now() + 2 * 24 * 3_600_000));
    expect((await runBnbTimers()).refundsAutoConfirmed).toBe(1);
    vi.useRealTimers();
    const row = await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ status: "REFUNDED", refundAutoConfirmed: true, cancelledBy: "HOST", cancelFinalStatus: "CANCELLED_BY_HOST" });
    expect((await post(admin, `/api/admin/reservations/${r.id}/cancel`, { reason: "Try again" })).status).toBe(409);
    // Filters accept the new status.
    expect((await request(app).get(`/api/host/reservations?status=REFUNDED`).set("Authorization", host.auth)).body.map((x: { id: string }) => x.id)).toEqual([r.id]);
    expect((await request(app).get(`/api/admin/reservations?status=REFUNDED`).set("Authorization", admin.auth)).body.total).toBe(1);
  });
});
