// W6 step 3 (A-55, spec §2): pay now through CribSpot by M-PESA STK. Daraja is mocked (no network, no money).
// Binding-proven: forged/replayed callbacks change nothing; amount mismatch → suspense; payment after expiry →
// suspense + refund item; concurrent double success → one confirmation and one suspense; confirms exactly once.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
const { queryStkStatus, initiateStayStkPush } = vi.hoisted(() => ({ queryStkStatus: vi.fn(), initiateStayStkPush: vi.fn() }));
vi.mock("../src/utils/mpesa", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/utils/mpesa")>();
  return { ...actual, queryStkStatus, initiateStayStkPush };
});
import request from "supertest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { reconcileStayPayments, settleStayPayment, normaliseMsisdn, STK_PROMPT_WINDOW_MS } from "../src/modules/stays/stayPayment.service";
import { interpretStkQueryResponse } from "../src/utils/mpesa";
import { collections } from "../src/modules/finance/finance.queries";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { checkLedgerInvariants, codeTotal, balanceOf, reservationShare } from "../src/modules/ledger/ledger.service";
import { invalidateRules } from "../src/modules/settings/platformRules";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
type U = { id: string; auth: string };
let host: U, guest: U;
let listingId: string;
let seq = 0;
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
const mk = async (email: string, role: "LISTER" | "RENTER") => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role, phone: `2547${String(20000000 + seq++).slice(-8)}` } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const ok = { kind: "RESULT", resultCode: 0, resultDesc: "ok" } as const;
const TOKEN_PATH = () => `/api/payments/mpesa/callback/${env.MPESA_CALLBACK_TOKEN}`;
let ref = 0;
function callback(checkoutId: string, o: { resultCode?: number; amount?: number | null; receipt?: string } = {}) {
  const rc = o.resultCode ?? 0;
  const items = [...(o.amount === null ? [] : [{ Name: "Amount", Value: o.amount ?? 11000 }]), { Name: "MpesaReceiptNumber", Value: o.receipt ?? `RCPT${++ref}X` }, { Name: "PhoneNumber", Value: 254712345678 }];
  return { Body: { stkCallback: { MerchantRequestID: "m-1", CheckoutRequestID: checkoutId, ResultCode: rc, ResultDesc: rc ? "Request cancelled by user" : "ok", ...(rc === 0 ? { CallbackMetadata: { Item: items } } : {}) } } };
}
const key = () => `pay-${Date.now()}-${++seq}-abcdefgh`;
const pay = (id: string, k = key(), phone = "0712 345 678") => request(app).post(`/api/reservations/${id}/pay`).set("Authorization", guest.auth).set("Idempotency-Key", k).send({ phone });

/** An accepted pay-now booking of KES 11,000 (2 nights × 5,000 + 1,000 cleaning). */
async function awaiting(a = 20, b = 22) {
  const { reservation: r } = await engine.requestStay(guest.id, `sp-${seq++}-abcdefghijkl`, { listingId, checkIn: day(a), checkOut: day(b), guests: 1 });
  await engine.accept(host.id, r.id, "PAY_NOW");
  return r;
}
let checkout = 0;
beforeEach(async () => {
  await truncateAll();
  invalidateRules();
  queryStkStatus.mockReset().mockResolvedValue(ok);
  initiateStayStkPush.mockReset().mockImplementation(async () => ({ CheckoutRequestID: `ws_CO_${++checkout}`, MerchantRequestID: "m" }));
  host = await mk("h@sp.cribspot.test", "LISTER");
  guest = await mk("g@sp.cribspot.test", "RENTER");
  listingId = (
    await prisma.stayListing.create({
      data: { hostId: host.id, slug: "sp", title: "Pay stay", status: "PUBLISHED", nightlyPriceKes: 5000, maxGuests: 2, county: "Nairobi", cancellationPolicy: "FIRM", estate: "Hidden Estate", charges: { create: [{ label: "Cleaning", kind: "FEE", amountKes: 1000 }] } },
    })
  ).id;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("acceptance", () => {
  it("snapshots the fee (4%), the host's net and the release date (check-in + 7 days); the host sees them in the quote", async () => {
    const { reservation: r } = await engine.requestStay(guest.id, `sp-q-abcdefghijkl`, { listingId, checkIn: day(20), checkOut: day(22), guests: 1 });
    const q = await request(app).get(`/api/host/reservations/${r.id}/pay-now-quote`).set("Authorization", host.auth);
    expect(q.body).toMatchObject({ totalKes: 11_000, feeKes: 440, hostNetKes: 10_560, feeDescription: "4%" });
    await engine.accept(host.id, r.id, "PAY_NOW");
    const row = await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ status: "AWAITING_PAYMENT", collectedViaCribSpot: true, platformFeeKes: 440, hostNetKes: 10_560 });
    expect(row.releaseAt!.toISOString()).toBe(new Date(toDate(day(20)).getTime() - 3 * 3_600_000 + 7 * 86_400_000).toISOString());
    // The guest sees no fee.
    const g = await request(app).get(`/api/reservations/${r.id}`).set("Authorization", guest.auth);
    expect(g.body.payNow).toMatchObject({ collectedViaCribSpot: true, feeKes: null, hostNetKes: null, paid: false });
  });

  it("a KES 0 booking is confirmed at acceptance with no payment", async () => {
    const { reservation: r } = await engine.requestStay(guest.id, `sp-z-abcdefghijkl`, { listingId, checkIn: day(30), checkOut: day(31), guests: 1 });
    await prisma.reservation.update({ where: { id: r.id }, data: { totalKes: 0, subtotalKes: 0, feesKes: 0, discountsKes: 0 } });
    await engine.accept(host.id, r.id, "PAY_NOW");
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "CONFIRMED", platformFeeKes: 0, hostNetKes: 0 });
    expect(await prisma.ledgerEntry.count()).toBe(0);
  });
});

describe("pay with M-PESA", () => {
  it("prompt → verified callback → CONFIRMED once; ledger Dr 1100 · Cr 2000 net · Cr 2500 fee; duplicates change nothing", async () => {
    const r = await awaiting();
    expect((await pay(r.id, key(), "123")).status).toBe(400);
    expect((await request(app).post(`/api/reservations/${r.id}/pay`).set("Authorization", guest.auth).send({ phone: "0712345678" })).status).toBe(400); // no key
    const k = key();
    const s = await pay(r.id, k);
    expect(s.status).toBe(201);
    expect(initiateStayStkPush).toHaveBeenCalledWith(expect.objectContaining({ amount: 11_000, phone: "254712345678", accountReference: r.code }));
    expect((await pay(r.id, k)).status).toBe(200); // replay: same attempt, no new prompt
    expect(initiateStayStkPush).toHaveBeenCalledTimes(1);
    expect((await pay(r.id)).body.error.code).toBe("PAYMENT_IN_PROGRESS"); // one prompt in flight

    const sp = await prisma.stayPayment.findFirstOrThrow({ where: { reservationId: r.id } });
    const body = callback(sp.checkoutRequestId!, { amount: 11_000, receipt: "QAB1CDE2F3" });
    expect((await request(app).post(TOKEN_PATH()).send(body)).body.ResultCode).toBe(0);
    const g = await request(app).get(`/api/reservations/${r.id}`).set("Authorization", guest.auth);
    expect(g.body.status).toBe("CONFIRMED");
    expect(g.body.privateDetails.estate).toBe("Hidden Estate");
    expect(g.body.payNow).toMatchObject({ paid: true, latestPayment: { status: "SUCCESS", receipt: "QAB1CDE2F3", disposition: "BOOKING" } });
    expect(await codeTotal(prisma, "1100")).toBe(11_000);
    expect(await balanceOf(prisma, { code: "2000", hostId: host.id })).toBe(10_560);
    expect(await balanceOf(prisma, { code: "2500", reservationId: r.id })).toBe(440);
    expect(await reservationShare(prisma, "2000", r.id)).toBe(10_560);

    // Duplicate and replayed callbacks: nothing more is posted, the booking confirms exactly once.
    await request(app).post(TOKEN_PATH()).send(body);
    await request(app).post("/api/payments/mpesa/callback").send(body);
    expect(await prisma.ledgerTransaction.count()).toBe(1);
    expect(await prisma.reservationEvent.count({ where: { reservationId: r.id, type: "PAYMENT_RECEIVED" } })).toBe(1);
    expect(await prisma.refundPayout.count()).toBe(0);
    expect(await prisma.stayPayment.findUniqueOrThrow({ where: { id: sp.id } })).toMatchObject({ disposition: "BOOKING", suspenseReason: null });
    expect((await checkLedgerInvariants()).ok).toBe(true);
  });

  it("forged callbacks change nothing: wrong token, unknown prompt, success not confirmed by STK Query, a receipt already used", async () => {
    const r = await awaiting();
    await pay(r.id);
    const sp = await prisma.stayPayment.findFirstOrThrow({ where: { reservationId: r.id } });
    expect((await request(app).post("/api/payments/mpesa/callback/not-the-token").send(callback(sp.checkoutRequestId!))).status).toBe(404);
    // A forged id: Daraja's STK Query does not know it (an error → indeterminate), so nothing is posted.
    queryStkStatus.mockResolvedValueOnce({ kind: "INDETERMINATE", reason: "provider HTTP 500" });
    await request(app).post(TOKEN_PATH()).send(callback("ws_CO_FORGED", { amount: 11_000 }));
    queryStkStatus.mockResolvedValueOnce({ kind: "RESULT", resultCode: 1032, resultDesc: "cancelled" });
    await request(app).post("/api/payments/mpesa/callback").send(callback(sp.checkoutRequestId!, { amount: 11_000 }));
    expect(await prisma.stayPayment.findUniqueOrThrow({ where: { id: sp.id } })).toMatchObject({ status: "FAILED" });
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "AWAITING_PAYMENT" });
    expect(await prisma.ledgerEntry.count()).toBe(0);

    // Retry after the failure, then a callback reusing a receipt already recorded elsewhere → ignored.
    await prisma.stayPayment.create({ data: { reservationId: r.id, guestId: guest.id, amountKes: 1, phone: "254700000001", status: "SUCCESS", idempotencyKey: "other-key-xxxxxxxxxxxx", receipt: "USED1RCPT" } });
    expect((await pay(r.id)).status).toBe(201);
    const sp2 = await prisma.stayPayment.findFirstOrThrow({ where: { reservationId: r.id, status: "PENDING" } });
    await request(app).post(TOKEN_PATH()).send(callback(sp2.checkoutRequestId!, { amount: 11_000, receipt: "USED1RCPT" }));
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "AWAITING_PAYMENT" });
    expect(await prisma.ledgerEntry.count()).toBe(0);
  });

  it("amount mismatch → suspense (Dr 1100 · Cr 2400) and a refund-queue item; never the host", async () => {
    const r = await awaiting();
    await pay(r.id);
    const sp = await prisma.stayPayment.findFirstOrThrow({ where: { reservationId: r.id } });
    await request(app).post(TOKEN_PATH()).send(callback(sp.checkoutRequestId!, { amount: 10_000 }));
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "AWAITING_PAYMENT" });
    expect(await prisma.stayPayment.findUniqueOrThrow({ where: { id: sp.id } })).toMatchObject({ status: "SUCCESS", disposition: "SUSPENSE", suspenseReason: "AMOUNT_MISMATCH" });
    expect(await codeTotal(prisma, "2400")).toBe(10_000);
    expect(await balanceOf(prisma, { code: "2000", hostId: host.id })).toBe(0);
    expect(await prisma.refundPayout.findFirstOrThrow()).toMatchObject({ amountKes: 10_000, source: "SUSPENSE", status: "DUE", guestId: guest.id });
    expect((await checkLedgerInvariants()).ok).toBe(true);
  });

  it("payment after the booking expired → suspense and a refund item", async () => {
    const r = await awaiting();
    await pay(r.id);
    const sp = await prisma.stayPayment.findFirstOrThrow({ where: { reservationId: r.id } });
    await prisma.reservation.update({ where: { id: r.id }, data: { paymentDueAt: new Date(Date.now() - 1000) } });
    expect(await engine.expire(r.id)).toBe(true);
    await request(app).post(TOKEN_PATH()).send(callback(sp.checkoutRequestId!, { amount: 11_000 }));
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "EXPIRED" });
    expect(await prisma.stayPayment.findUniqueOrThrow({ where: { id: sp.id } })).toMatchObject({ disposition: "SUSPENSE", suspenseReason: "NOT_PAYABLE" });
    expect(await prisma.refundPayout.count({ where: { source: "SUSPENSE", amountKes: 11_000 } })).toBe(1);
    expect(await codeTotal(prisma, "2400")).toBe(11_000);
  });

  it("two verified successes at once → exactly one confirmation and one suspense (duplicate)", async () => {
    const r = await awaiting();
    const a = await prisma.stayPayment.create({ data: { reservationId: r.id, guestId: guest.id, amountKes: 11_000, phone: "254712345678", idempotencyKey: "dup-a-xxxxxxxxxxxxxxxx", status: "FAILED", checkoutRequestId: "ws_A" } });
    const b = await prisma.stayPayment.create({ data: { reservationId: r.id, guestId: guest.id, amountKes: 11_000, phone: "254712345678", idempotencyKey: "dup-b-xxxxxxxxxxxxxxxx", status: "FAILED", checkoutRequestId: "ws_B" } });
    const out = await Promise.all([settleStayPayment(a.id, "RCPTA1", 11_000, "TEST"), settleStayPayment(b.id, "RCPTB1", 11_000, "TEST")]);
    expect(out.sort()).toEqual(["CONFIRMED", "SUSPENSE"]);
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "CONFIRMED" });
    expect(await prisma.reservationEvent.count({ where: { reservationId: r.id, type: "PAYMENT_RECEIVED" } })).toBe(1);
    expect(await codeTotal(prisma, "2400")).toBe(11_000);
    expect(await balanceOf(prisma, { code: "2000", hostId: host.id })).toBe(10_560);
    expect((await checkLedgerInvariants()).ok).toBe(true);
  });

  it("a failed prompt can be retried; prompts are rate-limited per booking", async () => {
    const r = await awaiting();
    for (let i = 0; i < 5; i++) {
      expect((await pay(r.id)).status).toBe(201);
      const sp = await prisma.stayPayment.findFirstOrThrow({ where: { reservationId: r.id, status: "PENDING" } });
      await request(app).post(TOKEN_PATH()).send(callback(sp.checkoutRequestId!, { resultCode: 1032 }));
      expect((await prisma.stayPayment.findUniqueOrThrow({ where: { id: sp.id } })).failureReason).toMatch(/cancelled/);
    }
    expect((await pay(r.id)).status).toBe(429);
  });

  it("reconcile settles a prompt whose callback was lost", async () => {
    const r = await awaiting();
    await pay(r.id);
    await prisma.stayPayment.updateMany({ data: { createdAt: new Date(Date.now() - 5 * 60_000) } });
    expect(await reconcileStayPayments()).toMatchObject({ checked: 1, settled: 1 });
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "CONFIRMED" });
  });

  it("H-037: an unmatched success (no booking, no package) is verified and held in suspense with a refund item; a replay adds nothing; failures are only logged", async () => {
    const superU = await prisma.user.create({ data: { name: "S", email: "s@sp.cribspot.test", password: "x", role: "SUPER_ADMIN" } });
    await request(app).post(TOKEN_PATH()).send(callback("ws_CO_UNKNOWN_FAIL", { resultCode: 1032 }));
    expect(await prisma.ledgerEntry.count()).toBe(0);
    const body = callback("ws_CO_UNMATCHED_1", { amount: 750, receipt: "UNM1RCPT01" });
    expect((await request(app).post(TOKEN_PATH()).send(body)).body.ResultCode).toBe(0);
    expect(await codeTotal(prisma, "2400")).toBe(750);
    expect(await codeTotal(prisma, "1100")).toBe(750);
    const item = await prisma.refundPayout.findFirstOrThrow();
    expect(item).toMatchObject({ source: "SUSPENSE", amountKes: 750, status: "DUE", reservationId: null, phone: "254712345678" });
    expect(item.reason).toMatch(/Unmatched — identify or refund/);
    expect(await prisma.notification.count({ where: { userId: superU.id, title: "Unmatched M-PESA payment" } })).toBe(1);
    // Replays (same callback, on either path, even at once) change nothing.
    await Promise.all([request(app).post(TOKEN_PATH()).send(body), request(app).post(TOKEN_PATH()).send(body), request(app).post("/api/payments/mpesa/callback").send(body)]);
    expect(await prisma.refundPayout.count()).toBe(1);
    expect(await codeTotal(prisma, "2400")).toBe(750);
    expect((await checkLedgerInvariants()).ok).toBe(true);
  });

  it("phone numbers are normalised to 2547…/2541…", () => {
    expect(normaliseMsisdn("0712 345 678")).toBe("254712345678");
    expect(normaliseMsisdn("+254 110 000 000")).toBe("254110000000");
    expect(normaliseMsisdn("0812345678")).toBeNull();
  });
});


/**
 * W6c (live test 6 Dec 2026): M-PESA answered 1037 after 18–19 s and 1038 after 29 s by callback while the prompt
 * had not reached the phone yet; a package prompt to the same phone arrived about a minute after sending. Recorded
 * Daraja bodies below; inside the prompt window such answers must not be final.
 */
describe("W6c: the STK prompt window", () => {
  const failure = (checkoutId: string, code: number, desc: string) => ({ Body: { stkCallback: { MerchantRequestID: "29115-34620561-1", CheckoutRequestID: checkoutId, ResultCode: code, ResultDesc: desc } } });
  const REC = {
    dsTimeout: [1037, "DS timeout user cannot be reached"] as const,
    unmapped: [1038, "Request cancelled by the system"] as const,
    cancelled: [1032, "Request cancelled by user"] as const,
    // STK Query while the prompt is still on its way (HTTP 500 body is INDETERMINATE in queryStkStatus; the 200 form here).
    queryProcessing: { requestId: "ab-1", errorCode: "500.001.1001", errorMessage: "The transaction is being processed" },
    query1037: { ResponseCode: "0", ResponseDescription: "The service request has been accepted successsfully", MerchantRequestID: "m", CheckoutRequestID: "c", ResultCode: "1037", ResultDesc: "DS timeout user cannot be reached" },
  };
  const age = (ms: number) => prisma.stayPayment.updateMany({ data: { createdAt: new Date(Date.now() - ms) } });
  const pending = (id: string) => prisma.stayPayment.findFirstOrThrow({ where: { reservationId: id } });

  it("an early 1037 callback (18 s) leaves the payment PENDING; a later success callback confirms the booking", async () => {
    const r = await awaiting();
    expect((await pay(r.id)).status).toBe(201);
    let sp = await pending(r.id);
    await age(18_000);
    expect((await request(app).post(TOKEN_PATH()).send(failure(sp.checkoutRequestId!, ...REC.dsTimeout))).body.ResultCode).toBe(0);
    sp = await pending(r.id);
    expect(sp).toMatchObject({ status: "PENDING", failureReason: null, earlyResultCode: 1037, earlyResultDesc: "DS timeout user cannot be reached" });
    // The guest is not told it failed: the booking still waits and a new prompt is refused while this one may arrive.
    expect((await pay(r.id)).status).toBe(409);
    // The prompt reaches the phone and the guest pays.
    await request(app).post(TOKEN_PATH()).send(callback(sp.checkoutRequestId!, { amount: 11_000 }));
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "CONFIRMED" });
    expect(await pending(r.id)).toMatchObject({ status: "SUCCESS" });
  });

  it("an early query answer of 'being processed' or 1037 inside the window changes nothing; after the window a 1037 query fails it with the timeout text", async () => {
    const r = await awaiting();
    await pay(r.id);
    const sp = await pending(r.id);
    await request(app).post(TOKEN_PATH()).send(failure(sp.checkoutRequestId!, ...REC.dsTimeout));
    queryStkStatus.mockResolvedValue(interpretStkQueryResponse(REC.queryProcessing));
    await age(30_000);
    expect(await reconcileStayPayments()).toMatchObject({ checked: 0 }); // inside the window: not even asked
    await age(STK_PROMPT_WINDOW_MS + 30_000);
    expect(await reconcileStayPayments()).toMatchObject({ checked: 1, stillPending: 1 });
    expect(await pending(r.id)).toMatchObject({ status: "PENDING" });
    queryStkStatus.mockResolvedValue(interpretStkQueryResponse(REC.query1037));
    expect(await reconcileStayPayments()).toMatchObject({ checked: 1, failed: 1 });
    expect(await pending(r.id)).toMatchObject({ status: "FAILED", resultCode: 1037, resultDesc: "DS timeout user cannot be reached", resultVia: "RECONCILE", failureReason: "The M-PESA prompt timed out before a PIN was entered." });
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "AWAITING_PAYMENT" });
  });

  it("a 1037 callback after the window fails it; a cancel (1032) is final at once; an unmapped code reads plainly for the guest and shows its code to admins", async () => {
    const a = await awaiting(20, 22);
    await pay(a.id);
    let sp = await pending(a.id);
    await age(STK_PROMPT_WINDOW_MS + 5_000);
    await request(app).post(TOKEN_PATH()).send(failure(sp.checkoutRequestId!, ...REC.dsTimeout));
    expect(await pending(a.id)).toMatchObject({ status: "FAILED", resultCode: 1037, resultVia: "CALLBACK", failureReason: "The M-PESA prompt timed out before a PIN was entered." });

    const b = await awaiting(40, 42);
    await pay(b.id);
    sp = await pending(b.id);
    await request(app).post(TOKEN_PATH()).send(failure(sp.checkoutRequestId!, ...REC.cancelled));
    expect(await pending(b.id)).toMatchObject({ status: "FAILED", resultCode: 1032, failureReason: "The M-PESA prompt was cancelled." });

    const c = await awaiting(60, 62);
    await pay(c.id);
    sp = await pending(c.id);
    await request(app).post(TOKEN_PATH()).send(failure(sp.checkoutRequestId!, ...REC.unmapped)); // 29 s: provisional
    expect(await pending(c.id)).toMatchObject({ status: "PENDING", earlyResultCode: 1038 });
    await prisma.stayPayment.updateMany({ where: { id: sp.id }, data: { createdAt: new Date(Date.now() - STK_PROMPT_WINDOW_MS - 5_000) } });
    await request(app).post(TOKEN_PATH()).send(failure(sp.checkoutRequestId!, ...REC.unmapped));
    expect(await pending(c.id)).toMatchObject({ status: "FAILED", resultCode: 1038, failureReason: "M-PESA did not complete the payment." });
    const g = await request(app).get(`/api/reservations/${c.id}`).set("Authorization", guest.auth);
    expect(JSON.stringify(g.body)).not.toContain("1038");
    const row = (await collections()).rows.find((x) => x.id === sp.id)!;
    expect(row.mpesa).toMatchObject({ early: { code: 1038, description: "Request cancelled by the system" }, result: { code: 1038, description: "Request cancelled by the system", via: "CALLBACK" } });
    expect(row.phone).toMatch(/^\+254 7•• ••• \d{3}$/);
  });
});
