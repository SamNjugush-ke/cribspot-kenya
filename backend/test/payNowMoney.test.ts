// W6 step 4 (A-55, spec §3): release, cancellations, refunds and disputes of bookings paid through CribSpot.
// Binding-proven: release only once under concurrency; a disputed booking is not released; Firm 50% arithmetic with
// the fee recomputed; a refund cannot exceed what is held, the amount sent must equal the amount due; the ledger
// invariant holds after every scenario.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { settleStayPayment } from "../src/modules/stays/stayPayment.service";
import { releaseDueEarnings, releaseOne } from "../src/modules/finance/payNowMoney.service";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { balanceOf, checkLedgerInvariants, codeTotal, postTransaction } from "../src/modules/ledger/ledger.service";
import { invalidateRules } from "../src/modules/settings/platformRules";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
type U = { id: string; auth: string };
let host: U, guest: U, admin: U, superA: U;
let listingId: string;
let seq = 0;
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
const mk = async (email: string, role: "LISTER" | "RENTER" | "ADMIN" | "SUPER_ADMIN") => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role, phone: `2547${String(30000000 + seq++).slice(-8)}` } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const invariantOk = async () => expect((await checkLedgerInvariants()).issues).toEqual([]);
const wallet = () => prisma.hostWallet.findUniqueOrThrow({ where: { hostId: host.id } });
const past = () => new Date(Date.now() - 60_000);

/** A pay-now booking of KES 11,000 (fee 440, host 10,560) paid through CribSpot and CONFIRMED. */
async function paid(a = 20, b = 22) {
  const { reservation: r } = await engine.requestStay(guest.id, `pm-${seq++}-abcdefghijkl`, { listingId, checkIn: day(a), checkOut: day(b), guests: 1 });
  await engine.accept(host.id, r.id, "PAY_NOW");
  const sp = await prisma.stayPayment.create({ data: { reservationId: r.id, guestId: guest.id, amountKes: 11_000, phone: "254712345678", idempotencyKey: `pm-key-${seq++}-xxxxxxxxxx`, checkoutRequestId: `ws_${seq++}` } });
  expect(await settleStayPayment(sp.id, `RC${seq++}PAID`, 11_000, "TEST")).toBe("CONFIRMED");
  return r;
}
const markPaid = (itemId: string, body: object, u: U = superA) => request(app).post(`/api/admin/finance/refunds/${itemId}/mark-paid`).set("Authorization", u.auth).send(body);

beforeEach(async () => {
  await truncateAll();
  invalidateRules();
  host = await mk("h@pm.cribspot.test", "LISTER");
  guest = await mk("g@pm.cribspot.test", "RENTER");
  admin = await mk("a@pm.cribspot.test", "ADMIN");
  superA = await mk("s@pm.cribspot.test", "SUPER_ADMIN");
  listingId = (
    await prisma.stayListing.create({
      data: { hostId: host.id, slug: "pm", title: "Money stay", status: "PUBLISHED", nightlyPriceKes: 5000, maxGuests: 2, county: "Nairobi", cancellationPolicy: "FIRM", charges: { create: [{ label: "Cleaning", kind: "FEE", amountKes: 1000 }] } },
    })
  ).id;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("release", () => {
  it("releases once at releaseAt, even when runs race: 2000 → 2100 and 2500 → 4100 (cash 1100 → 1200)", async () => {
    const r = await paid();
    expect(await releaseDueEarnings()).toEqual({ due: 0, released: 0 }); // not yet due
    await prisma.reservation.update({ where: { id: r.id }, data: { releaseAt: past() } });
    const out = await Promise.all([releaseOne(r.id), releaseOne(r.id), releaseDueEarnings()]);
    expect(out.filter((x) => typeof x === "number")).toEqual([10_560]);
    expect((out[2] as { released: number }).released).toBe(0);
    expect(await wallet()).toMatchObject({ pendingKes: 0, availableKes: 10_560 });
    expect(await codeTotal(prisma, "4100")).toBe(440);
    expect(await codeTotal(prisma, "1200")).toBe(440);
    expect(await codeTotal(prisma, "1100")).toBe(10_560);
    expect(await prisma.ledgerTransaction.count({ where: { kind: "EARNINGS_RELEASED" } })).toBe(1);
    await invariantOk();
  });

  it("a booking in dispute is not released; after the decision (restore) it is", async () => {
    const r = await paid();
    await engine.openDispute("GUEST", guest.id, r.id, "The place was not as described at all.");
    await prisma.reservation.update({ where: { id: r.id }, data: { releaseAt: past() } });
    expect((await releaseDueEarnings()).released).toBe(0);
    expect(await wallet()).toMatchObject({ pendingKes: 10_560, availableKes: 0 });
    const d = await prisma.stayDispute.findFirstOrThrow({ where: { reservationId: r.id } });
    expect((await request(app).post(`/api/admin/stay-disputes/${d.id}/decide`).set("Authorization", admin.auth).send({ outcome: "RESTORE", note: "Checked with both sides." })).status).toBe(200);
    expect((await releaseDueEarnings()).released).toBe(1);
    expect(await wallet()).toMatchObject({ availableKes: 10_560 });
    await invariantOk();
  });
});

describe("cancellations and the refund queue", () => {
  it("Firm, late guest cancellation: 50% refunded, fee recomputed on the kept half; refund queue → REFUNDED; kept share released", async () => {
    const r = await paid(5, 7); // within 14 days of check-in → 50% (Firm)
    const c = await request(app).post(`/api/reservations/${r.id}/cancel`).set("Authorization", guest.auth).send({ reasonCode: "CHANGE_OF_PLANS" });
    expect(c.body).toMatchObject({ status: "CANCELLATION_REFUND_PENDING", cancellation: { refundEntitledKes: 5_500, reversalReference: null } });
    expect(await balanceOf(prisma, { code: "2300", reservationId: r.id })).toBe(5_500);
    expect(await wallet()).toMatchObject({ pendingKes: 5_280 }); // 5,500 kept − 4% fee 220
    expect(await balanceOf(prisma, { code: "2500", reservationId: r.id })).toBe(220);
    await invariantOk();
    // The guest cannot confirm before CribSpot sends it; the host has nothing to send.
    expect((await request(app).post(`/api/reservations/${r.id}/refund-confirmation`).set("Authorization", guest.auth).send({ received: true })).body.error.code).toBe("REFUND_NOT_SENT");
    expect((await request(app).post(`/api/host/reservations/${r.id}/record-reversal`).set("Authorization", host.auth).send({ reversalReference: "REV123456" })).body.error.code).toBe("REFUNDED_BY_CRIBSPOT");

    const item = await prisma.refundPayout.findFirstOrThrow({ where: { reservationId: r.id } });
    expect(item).toMatchObject({ source: "CANCELLATION", amountKes: 5_500, phone: "254712345678", status: "DUE" });
    expect((await request(app).get("/api/admin/finance/refunds?status=DUE").set("Authorization", admin.auth)).status).toBe(403); // PROCESS_REFUNDS: super admin by default
    const sentAt = new Date().toISOString();
    expect((await markPaid(item.id, { reference: "SKREF00001", amountSentKes: 5_000, sentAt, confirm: true })).body.error.code).toBe("AMOUNT_MISMATCH");
    expect((await markPaid(item.id, { reference: "SKREF00001", amountSentKes: 5_500, sentAt })).status).toBe(400); // no review tick
    const ok = await markPaid(item.id, { reference: "SKREF00001", amountSentKes: 5_500, sentAt, chargesKes: 33, confirm: true });
    expect(ok.status).toBe(200);
    expect((await markPaid(item.id, { reference: "SKREF00002", amountSentKes: 5_500, sentAt, confirm: true })).body.error.code).toBe("ALREADY_PAID");
    expect(await codeTotal(prisma, "5000")).toBe(33);
    expect(await balanceOf(prisma, { code: "2300", reservationId: r.id })).toBe(0);
    const done = await request(app).post(`/api/reservations/${r.id}/refund-confirmation`).set("Authorization", guest.auth).send({ received: true });
    expect(done.body.status).toBe("REFUNDED");
    await prisma.reservation.update({ where: { id: r.id }, data: { releaseAt: past() } });
    await releaseDueEarnings();
    expect(await wallet()).toMatchObject({ pendingKes: 0, availableKes: 5_280 });
    expect(await codeTotal(prisma, "4100")).toBe(220);
    await invariantOk();
  });

  it("a host cancellation refunds in full: no fee, nothing kept", async () => {
    const r = await paid();
    const c = await request(app).post(`/api/host/reservations/${r.id}/cancel`).set("Authorization", host.auth).send({ reasonCode: "EMERGENCY" });
    expect(c.body.cancellation.refundEntitledKes).toBe(11_000);
    expect(await wallet()).toMatchObject({ pendingKes: 0 });
    expect(await balanceOf(prisma, { code: "2500", reservationId: r.id })).toBe(0);
    expect(await balanceOf(prisma, { code: "2300", reservationId: r.id })).toBe(11_000);
    await invariantOk();
  });

  it("a refund cannot exceed what CribSpot holds; references are unique; nobody refunds themselves", async () => {
    const r = await paid();
    const big = await request(app).post(`/api/admin/reservations/${r.id}/cancel`).set("Authorization", admin.auth).send({ reason: "Listing removed", refund: { amountKes: 12_000 } });
    expect(big.body.error.code).toBe("REFUND_TOO_LARGE");
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "CONFIRMED" });
    expect((await request(app).post(`/api/admin/reservations/${r.id}/cancel`).set("Authorization", admin.auth).send({ reason: "Listing removed", refund: { amountKes: 11_000 } })).status).toBe(200);
    const item = await prisma.refundPayout.findFirstOrThrow({ where: { reservationId: r.id } });
    const used = await prisma.refundPayout.create({ data: { amountKes: 5, source: "SUSPENSE", reason: "x", status: "PAID", reference: "TAKENREF1" } });
    expect(used.id).toBeTruthy();
    expect((await markPaid(item.id, { reference: "TAKENREF1", amountSentKes: 11_000, sentAt: new Date().toISOString(), confirm: true })).body.error.code).toBe("DUPLICATE_REFERENCE");
    const mine = await prisma.refundPayout.create({ data: { amountKes: 10, source: "SUSPENSE", reason: "x", guestId: superA.id } });
    expect((await markPaid(mine.id, { reference: "SELFREF001", amountSentKes: 10, sentAt: new Date().toISOString(), confirm: true })).body.error.code).toBe("SELF_PROCESSING");
    await invariantOk();
  });
});

describe("admin cancellations of a booking paid through CribSpot (H-037 → A-59)", () => {
  it("the refund must be chosen explicitly (0 to the amount paid); the chosen split posts and is audited", async () => {
    const cancel = (id: string, body: object) => request(app).post(`/api/admin/reservations/${id}/cancel`).set("Authorization", admin.auth).send(body);
    const a = await paid(20, 22);
    const none = await cancel(a.id, { reason: "Listing removed by CribSpot" });
    expect(none.body.error.code).toBe("REFUND_AMOUNT_REQUIRED");
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "CONFIRMED" });
    // A partial refund: 4,000 to the guest; the host keeps 7,000 less the 4% fee recomputed on it (280) → 6,720.
    expect((await cancel(a.id, { reason: "Listing removed by CribSpot", refund: { amountKes: 4_000 } })).status).toBe(200);
    expect(await balanceOf(prisma, { code: "2300", reservationId: a.id })).toBe(4_000);
    expect(await wallet()).toMatchObject({ pendingKes: 6_720 });
    expect(await balanceOf(prisma, { code: "2500", reservationId: a.id })).toBe(280);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "RESERVATION_CANCELLED_BY_ADMIN", targetId: a.id } });
    expect(audit.metadata).toMatchObject({ paidThroughCribSpot: true, paidKes: 11_000, refundKes: 4_000, hostKeepsBeforeFeeKes: 7_000 });
    // An explicit 0: nothing refunded, the host keeps the payment (released on the usual date).
    const b = await paid(30, 32);
    expect((await cancel(b.id, { reason: "Guest broke the house rules", refund: { amountKes: 0 } })).body.status).toBe("CANCELLED_BY_ADMIN");
    expect(await prisma.refundPayout.count({ where: { reservationId: b.id } })).toBe(0);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: "RESERVATION_CANCELLED_BY_ADMIN", targetId: b.id } })).metadata).toMatchObject({ refundKes: 0, hostKeepsBeforeFeeKes: 11_000 });
    await prisma.reservation.update({ where: { id: b.id }, data: { releaseAt: past() } });
    await releaseDueEarnings();
    expect(await wallet()).toMatchObject({ availableKes: 10_560 });
    // A dispute decided as a CribSpot cancellation needs the same explicit choice.
    const c = await paid(40, 42);
    await engine.openDispute("GUEST", guest.id, c.id, "The host asked me to leave on the first night.");
    const d = await prisma.stayDispute.findFirstOrThrow({ where: { reservationId: c.id } });
    const decide = (body: object) => request(app).post(`/api/admin/stay-disputes/${d.id}/decide`).set("Authorization", admin.auth).send(body);
    expect((await decide({ outcome: "CANCELLED_BY_ADMIN", note: "Host at fault." })).body.error.code).toBe("REFUND_AMOUNT_REQUIRED");
    expect((await decide({ outcome: "CANCELLED_BY_ADMIN", note: "Host at fault.", refund: { amountKes: 11_000 } })).status).toBe(200);
    expect(await balanceOf(prisma, { code: "2300", reservationId: c.id })).toBe(11_000);
    await invariantOk();
  });
});

describe("disputes after release", () => {
  it("a refund decided after release comes from the host's available balance; a shortfall becomes host debt (1300), netted from the next release", async () => {
    const r = await paid();
    await prisma.reservation.update({ where: { id: r.id }, data: { releaseAt: past() } });
    await releaseDueEarnings();
    // The host already moved most of it out (as a withdrawal would): 10,000 of 10,560 in progress.
    await prisma.$transaction((tx) => postTransaction(tx, { kind: "TEST_WITHDRAWAL", lines: [{ code: "2100", hostId: host.id, debit: 10_000 }, { code: "2200", hostId: host.id, credit: 10_000 }] }));
    await prisma.reservation.update({ where: { id: r.id }, data: { status: "COMPLETED" } });
    await engine.openDispute("GUEST", guest.id, r.id, "Nobody was there to let us in at all.");
    const d = await prisma.stayDispute.findFirstOrThrow({ where: { reservationId: r.id } });
    const dec = await request(app).post(`/api/admin/stay-disputes/${d.id}/decide`).set("Authorization", admin.auth).send({ outcome: "CANCELLED_BY_ADMIN", note: "Host failed to provide access.", refund: { amountKes: 11_000 } });
    expect(dec.status).toBe(200);
    // Fee back 440 (from 4100); host part 10,560: 560 available, 10,000 shortfall → debt.
    expect(await wallet()).toMatchObject({ availableKes: 0, inWithdrawalKes: 10_000, debtKes: 10_000 });
    expect(await codeTotal(prisma, "4100")).toBe(0);
    expect(await balanceOf(prisma, { code: "2300", reservationId: r.id })).toBe(11_000);
    expect(await prisma.refundPayout.findFirstOrThrow({ where: { reservationId: r.id } })).toMatchObject({ source: "DISPUTE", amountKes: 11_000 });
    await invariantOk();

    // The next booking's release pays the debt first.
    const r2 = await paid(40, 42);
    await prisma.reservation.update({ where: { id: r2.id }, data: { releaseAt: past() } });
    await releaseDueEarnings();
    expect(await wallet()).toMatchObject({ availableKes: 560, debtKes: 0 });
    await invariantOk();
  });
});
