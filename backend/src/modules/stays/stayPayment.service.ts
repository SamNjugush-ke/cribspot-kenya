// backend/src/modules/stays/stayPayment.service.ts — W6 (A-55, spec §2): pay now through CribSpot by M-PESA STK.
//
//  - At acceptance the fee (schedule in force), the host's net and the release time are snapshotted on the booking.
//  - The guest starts an STK push (account reference = booking code). One prompt in flight per booking (partial
//    unique index); retries after a failure; an Idempotency-Key; rate limits per booking and per guest.
//  - A callback arrives on the token path and is verified exactly like package payments: STK Query must say 0;
//    the receipt is unique. Then ONE transaction settles it: StayPayment SUCCESS, and either the booking moves
//    AWAITING_PAYMENT → CONFIRMED (compare-and-set) with Dr 1100 · Cr 2000 host net · Cr 2500 fee, or — late,
//    duplicate, wrong amount or not payable — Dr 1100 · Cr 2400 suspense and a refund-queue item. Suspense money
//    never reaches a host.
//  - The reconcile job re-queries prompts with no result after 2 minutes (lost callbacks).
//  - Phones and receipts are never logged unmasked.
import { Prisma, ReservationActor, ReservationStatus as S, StayPaymentMode, StayPaymentStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { DomainError } from "../../lib/http/errors";
import { logger } from "../../lib/logger";
import { initiateStayStkPush, isProvisionalFailure, queryStkStatus, STK_PROMPT_WINDOW_MS } from "../../utils/mpesa";
import { KENYAN_PHONE_HINT, maskKenyanPhone, normaliseKenyanMsisdn } from "../../lib/phone";
import { mask, type ExtractedCallback, type CallbackOutcome } from "../payments/mpesaCallback.service";
import { postTransaction } from "../ledger/ledger.service";
import { computeFee, currentFeeSchedule, describeFee } from "../fees/fees.service";
import { currentRules, formatHours, getRules } from "../settings/platformRules";
import { nairobiInstant } from "./pricing";
import { enqueue } from "./outbox";
import { cas, loadReservation, recordEvent, reservationNotes } from "./reservation.service";
import { recordMpesaResult } from "../../lib/observability/metrics";
import { trackServer } from "../analytics/events";

type Tx = Prisma.TransactionClient;
const DAY = 86_400_000;
const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;
const dayText = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric" }).format(d);

/** Technical anti-abuse limits on prompts (A-58: rate limits are fixed in code). */
export const STK_LIMITS = { perReservation: 5, perReservationWindowMs: 15 * 60_000, perGuest: 10, perGuestWindowMs: 60 * 60_000, staleAfterMs: 90_000 };

/** W6c: kept as an alias of the one shared standard (src/lib/phone.ts). */
export const normaliseMsisdn = (raw: string): string | null => normaliseKenyanMsisdn(raw);

/** W6c / A-60: the prompt window and the payer-only answers are shared with package checkout (utils/mpesa.ts). */
export { STK_PROMPT_WINDOW_MS };

/* --------------------------------- acceptance --------------------------------- */

/** The fee split and release time for a pay-now booking under the schedule and settings in force now. */
export async function payNowSplit(tx: Tx | typeof prisma, r: { totalKes: number; checkIn: Date }) {
  const schedule = await currentFeeSchedule(tx);
  const feeKes = computeFee(schedule, r.totalKes);
  const releaseDelayDays = (await getRules()).payments.releaseDelayDays;
  const releaseAt = new Date(nairobiInstant(r.checkIn, "00:00").getTime() + releaseDelayDays * DAY);
  return { feeKes, hostNetKes: r.totalKes - feeKes, feeScheduleId: schedule.id, releaseAt, schedule };
}

/** What the host sees in the accept dialog for "Pay now". */
export async function payNowQuote(hostId: string, id: string) {
  const r = await loadReservation(prisma, id);
  if (r.hostId !== hostId) throw new DomainError("NOT_FOUND", 404, "Reservation not found.");
  const s = await payNowSplit(prisma, r);
  return { totalKes: r.totalKes, feeKes: s.feeKes, hostNetKes: s.hostNetKes, feeDescription: describeFee(s.schedule), releaseAt: s.releaseAt, paymentHours: currentRules().bnb.timing.paymentHours };
}

/* --------------------------------- start a prompt --------------------------------- */

export type StayPaymentView = { id: string; status: StayPaymentStatus; amountKes: number; phone: string; receipt: string | null; failureReason: string | null; disposition: string | null; createdAt: Date; completedAt: Date | null };
export function stayPaymentView(p: { id: string; status: StayPaymentStatus; amountKes: number; phone: string; receipt: string | null; failureReason: string | null; disposition: string | null; createdAt: Date; completedAt: Date | null }): StayPaymentView {
  return { id: p.id, status: p.status, amountKes: p.amountKes, phone: maskKenyanPhone(p.phone), receipt: p.receipt, failureReason: p.failureReason, disposition: p.disposition, createdAt: p.createdAt, completedAt: p.completedAt };
}

const FAILURE_TEXT: Record<number, string> = {
  1: "Your M-PESA balance was not enough for this payment.",
  1032: "The M-PESA prompt was cancelled.",
  1037: "The M-PESA prompt timed out before a PIN was entered.",
  2001: "The M-PESA PIN was wrong.",
};
const failureText = (code: number | null | undefined, fallback = "M-PESA did not complete the payment.") => (code != null && FAILURE_TEXT[code]) || fallback;

/**
 * Guest starts "Pay KES X with M-PESA". Idempotent by key; one prompt in flight; a stale prompt (no result after
 * 90 s) is first checked with STK Query; rate-limited per booking and per guest.
 */
export async function startStayPayment(guestId: string, id: string, phoneRaw: string, idempotencyKey: string) {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey ?? "")) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED", 400, "Send an Idempotency-Key header (16–128 letters, digits, - or _).");
  const phone = normaliseMsisdn(phoneRaw);
  if (!phone) throw new DomainError("INVALID_PHONE", 400, KENYAN_PHONE_HINT);
  const key = `${guestId}:${idempotencyKey}`;
  const prior = await prisma.stayPayment.findUnique({ where: { idempotencyKey: key } });
  if (prior) {
    if (prior.reservationId !== id) throw new DomainError("IDEMPOTENCY_KEY_REUSED", 409, "This request key was used for another booking.");
    return { payment: stayPaymentView(prior), replay: true };
  }
  const r = await loadReservation(prisma, id);
  if (r.guestId !== guestId) throw new DomainError("NOT_FOUND", 404, "Reservation not found.");
  if (!r.collectedViaCribSpot || r.paymentMode !== StayPaymentMode.PAY_NOW) throw new DomainError("NOT_PAYABLE", 409, "This booking is not paid through CribSpot.");
  if (r.status !== S.AWAITING_PAYMENT) throw new DomainError("NOT_PAYABLE", 409, "This booking is not waiting for payment.");
  if (r.paymentDueAt && r.paymentDueAt <= new Date()) throw new DomainError("PAYMENT_WINDOW_CLOSED", 409, "The time to pay has passed.");

  // A prompt already in flight: check a stale one with STK Query, else ask the guest to wait.
  const pending = await prisma.stayPayment.findFirst({ where: { reservationId: id, status: StayPaymentStatus.PENDING } });
  if (pending) {
    if (Date.now() - pending.createdAt.getTime() < STK_LIMITS.staleAfterMs) throw new DomainError("PAYMENT_IN_PROGRESS", 409, "An M-PESA prompt is already on its way. Check your phone, or try again in a minute.");
    if (pending.checkoutRequestId) {
      const q = await queryStkStatus(pending.checkoutRequestId);
      if (q.kind === "INDETERMINATE") throw new DomainError("PAYMENT_IN_PROGRESS", 409, "M-PESA is still processing the last prompt. Try again in a minute.");
      if (q.resultCode === 0) {
        await settleStayPayment(pending.id, null, pending.amountKes, "QUERY");
        throw new DomainError("ALREADY_PAID", 409, "Your payment was received. Refresh the page.");
      }
      await failStayPayment(pending.id, q.resultCode, "QUERY", q.resultDesc);
    } else await failStayPayment(pending.id, null, "NO_PROMPT_SENT");
  }

  const since = (ms: number) => new Date(Date.now() - ms);
  const [perRes, perGuest] = await Promise.all([
    prisma.stayPayment.count({ where: { reservationId: id, createdAt: { gt: since(STK_LIMITS.perReservationWindowMs) } } }),
    prisma.stayPayment.count({ where: { guestId, createdAt: { gt: since(STK_LIMITS.perGuestWindowMs) } } }),
  ]);
  if (perRes >= STK_LIMITS.perReservation || perGuest >= STK_LIMITS.perGuest) throw new DomainError("RATE_LIMITED", 429, "Too many payment attempts. Wait a few minutes and try again.");

  let sp;
  try {
    sp = await prisma.stayPayment.create({ data: { reservationId: id, guestId, amountKes: r.totalKes, phone, idempotencyKey: key } });
  } catch (e) {
    const code = (e as { code?: string }).code;
    const target = String((e as { meta?: { target?: unknown } }).meta?.target ?? (e as Error).message);
    if (code === "P2002" && /idempotencyKey/.test(target)) {
      const again = await prisma.stayPayment.findUniqueOrThrow({ where: { idempotencyKey: key } });
      return { payment: stayPaymentView(again), replay: true };
    }
    if (code === "P2002" || /StayPayment_one_pending_per_reservation/.test(String((e as Error).message))) throw new DomainError("PAYMENT_IN_PROGRESS", 409, "An M-PESA prompt is already on its way. Check your phone.");
    throw e;
  }
  try {
    const res = await initiateStayStkPush({ amount: r.totalKes, phone, accountReference: r.code, description: `CribSpot booking ${r.code}` });
    if (!res.CheckoutRequestID) throw new Error("no CheckoutRequestID");
    sp = await prisma.stayPayment.update({ where: { id: sp.id }, data: { checkoutRequestId: res.CheckoutRequestID, merchantRequestId: res.MerchantRequestID ?? null, stkResponseCode: res.ResponseCode ?? null, stkResponseDesc: (res.CustomerMessage ?? res.ResponseDescription ?? "").slice(0, 300) || null } });
    logger.info({ stayPaymentId: sp.id, reservationId: id, phone: mask(phone), responseCode: res.ResponseCode, customerMessage: res.CustomerMessage }, "[stay-pay] STK sent");
    trackServer("payment_started", { service: "BNB", userId: guestId, subjectId: id }); // W7-5
  } catch (err) {
    await prisma.stayPayment.updateMany({ where: { id: sp.id, status: StayPaymentStatus.PENDING }, data: { status: StayPaymentStatus.FAILED, failureReason: "The M-PESA prompt could not be sent. Try again.", completedAt: new Date() } });
    logger.warn({ stayPaymentId: sp.id, err: (err as Error)?.name }, "[stay-pay] STK request failed");
    throw new DomainError("MPESA_UNAVAILABLE", 502, "The M-PESA prompt could not be sent. Try again in a moment.");
  }
  return { payment: stayPaymentView(sp), replay: false };
}

/** PENDING → FAILED (conditional) with a reason the guest can read and M-PESA's own code and text for support. */
export async function failStayPayment(id: string, resultCode: number | null, via: string, resultDesc?: string | null) {
  const { count } = await prisma.stayPayment.updateMany({
    where: { id, status: StayPaymentStatus.PENDING },
    data: { status: StayPaymentStatus.FAILED, resultCode, resultDesc: resultDesc?.slice(0, 300) ?? null, resultVia: via, failureReason: failureText(resultCode), completedAt: new Date() },
  });
  if (count) recordMpesaResult("stay", resultCode, true); // W7-4 metrics
  if (count) trackServer("payment_failed", { service: "BNB", subjectId: id }); // W7-5
  if (count) logger.info({ stayPaymentId: id, resultCode, resultDesc, via }, "[stay-pay] failed");
  return count === 1;
}

/** W6c: a timeout-type failure inside the prompt window — recorded, not final. */
async function recordEarlyResult(id: string, resultCode: number, resultDesc: string | null | undefined) {
  await prisma.stayPayment.updateMany({ where: { id, status: StayPaymentStatus.PENDING }, data: { earlyResultCode: resultCode, earlyResultDesc: resultDesc?.slice(0, 300) ?? null, earlyResultAt: new Date() } });
}

/* --------------------------------- settlement --------------------------------- */

export type SettleOutcome = "CONFIRMED" | "SUSPENSE" | "ALREADY_FINAL";

/**
 * A verified M-PESA payment (query 0). ONE transaction: the StayPayment becomes SUCCESS (receipt unique), then the
 * booking is locked; if it is still waiting for exactly this amount within its deadline it is CONFIRMED and the
 * money posts to the host's pending earnings and the fee; otherwise the money posts to suspense with a refund item.
 */
export async function settleStayPayment(stayPaymentId: string, receipt: string | null, amountPaidKes: number, via: string): Promise<SettleOutcome> {
  try {
    return await prisma.$transaction(async (tx) => {
      const now = new Date();
      const { count } = await tx.stayPayment.updateMany({
        where: { id: stayPaymentId, status: { in: [StayPaymentStatus.PENDING, StayPaymentStatus.FAILED, StayPaymentStatus.EXPIRED] } },
        data: { status: StayPaymentStatus.SUCCESS, receipt, callbackAmountKes: amountPaidKes, completedAt: now, failureReason: null },
      });
      if (count !== 1) return "ALREADY_FINAL" as const;
      const sp = await tx.stayPayment.findUniqueOrThrow({ where: { id: stayPaymentId } });
      await tx.$executeRaw`SELECT 1 FROM "Reservation" WHERE "id" = ${sp.reservationId} FOR UPDATE`;
      const r = await loadReservation(tx, sp.reservationId);

      let suspense: string | null = null;
      if (r.status !== S.AWAITING_PAYMENT) suspense = r.status === S.CONFIRMED || r.status === S.COMPLETED ? "DUPLICATE" : "NOT_PAYABLE";
      else if (amountPaidKes !== r.totalKes) suspense = "AMOUNT_MISMATCH";
      else if (r.paymentDueAt && r.paymentDueAt <= now) suspense = "LATE";
      else if (!r.collectedViaCribSpot || r.platformFeeKes == null || r.hostNetKes == null) suspense = "NOT_PAYABLE";

      if (!suspense) {
        await cas(tx, r, [S.AWAITING_PAYMENT], S.CONFIRMED, { confirmedAt: now, paymentConfirmedAt: now, paymentReference: receipt, paymentDueAt: null });
        await tx.stayPayment.update({ where: { id: sp.id }, data: { disposition: "BOOKING" } });
        await postTransaction(tx, {
          kind: "STAY_PAYMENT_COLLECTED",
          idempotencyKey: `stay-payment:${sp.id}`,
          reservationId: r.id,
          stayPaymentId: sp.id,
          memo: `Booking ${r.code}`,
          lines: [
            { code: "1100", debit: r.totalKes, forReservationId: r.id },
            { code: "2000", hostId: r.hostId, credit: r.hostNetKes!, forReservationId: r.id },
            { code: "2500", reservationId: r.id, credit: r.platformFeeKes! },
          ],
        });
        await recordEvent(tx, r, "PAYMENT_RECEIVED", S.CONFIRMED, ReservationActor.SYSTEM, null, null, { via, amountKes: amountPaidKes });
        await enqueue(
          tx,
          reservationNotes(
            r,
            "paid-cribspot",
            ["Payment received — booking confirmed", `We received ${kes(r.totalKes)} by M-PESA${receipt ? ` (receipt ${receipt})` : ""}. CribSpot holds it until your stay. The address and check-in details are on your trip page.`],
            ["Paid through CribSpot — booking confirmed", `The guest paid ${kes(r.totalKes)} through CribSpot. You receive ${kes(r.hostNetKes!)} after CribSpot's fee of ${kes(r.platformFeeKes!)}, available to withdraw from ${r.releaseAt ? dayText(r.releaseAt) : "the release date"}.`]
          )
        );
        logger.info({ stayPaymentId: sp.id, reservationId: r.id, receipt: mask(receipt), via }, "[stay-pay] booking confirmed");
        trackServer("payment_succeeded", { service: "BNB", userId: r.guestId, subjectId: r.id }); // W7-5
        return "CONFIRMED" as const;
      }

      await tx.stayPayment.update({ where: { id: sp.id }, data: { disposition: "SUSPENSE", suspenseReason: suspense } });
      const item = await tx.refundPayout.create({
        data: { reservationId: r.id, stayPaymentId: sp.id, guestId: sp.guestId, phone: sp.phone, amountKes: amountPaidKes, source: "SUSPENSE", reason: SUSPENSE_TEXT[suspense] },
      });
      await postTransaction(tx, {
        kind: "STAY_PAYMENT_SUSPENSE",
        idempotencyKey: `stay-payment:${sp.id}`,
        reservationId: r.id,
        stayPaymentId: sp.id,
        refundPayoutId: item.id,
        memo: `${suspense} · booking ${r.code}`,
        lines: [
          { code: "1100", debit: amountPaidKes, forReservationId: r.id },
          { code: "2400", credit: amountPaidKes, forReservationId: r.id },
        ],
      });
      await tx.auditLog.create({ data: { actorId: null, action: "STAY_PAYMENT_SUSPENSE", targetType: "STAY_PAYMENT", targetId: sp.id, metadata: { reason: suspense, reservationId: r.id, amountKes: amountPaidKes } } });
      await enqueue(tx, [
        { key: `stay-pay:${sp.id}:suspense`, userId: sp.guestId, title: "We received a payment we will refund", body: `We received ${kes(amountPaidKes)} by M-PESA for booking ${r.code}, but ${SUSPENSE_TEXT[suspense].toLowerCase()} CribSpot will refund it to the number it came from.`, link: `/trips/${r.code}` },
      ]);
      logger.warn({ stayPaymentId: sp.id, reservationId: r.id, reason: suspense, via }, "[stay-pay] payment to suspense");
      return "SUSPENSE" as const;
    });
  } catch (e) {
    // A receipt already recorded on another payment: a replay. Nothing changes.
    if ((e as { code?: string }).code === "P2002") {
      logger.warn({ stayPaymentId, receipt: mask(receipt) }, "[stay-pay] receipt already used; ignored");
      return "ALREADY_FINAL";
    }
    throw e;
  }
}

const SUSPENSE_TEXT: Record<string, string> = {
  LATE: "The payment arrived after the time to pay had passed.",
  DUPLICATE: "The booking was already paid.",
  AMOUNT_MISMATCH: "The amount did not match the booking total.",
  NOT_PAYABLE: "The booking was no longer waiting for payment.",
};

/* --------------------------------- callbacks --------------------------------- */

/** Handles a Daraja callback whose CheckoutRequestID belongs to a stay payment (called by the package handler). */
export async function processStayStkCallback(cb: ExtractedCallback, opts: { trusted: boolean }): Promise<CallbackOutcome | null> {
  const sp = await prisma.stayPayment.findUnique({ where: { checkoutRequestId: cb.checkoutRequestId } });
  if (!sp) return null;
  const log = { stayPaymentId: sp.id, resultCode: cb.resultCode, trusted: opts.trusted, receipt: mask(cb.receipt), phone: mask(cb.phone) };
  if (sp.status === StayPaymentStatus.SUCCESS) {
    logger.info(log, "[stay-pay] duplicate callback ignored");
    return "ALREADY_FINAL";
  }
  logger.info({ ...log, resultDesc: cb.resultDesc, ageMs: Date.now() - sp.createdAt.getTime() }, "[stay-pay] callback received");
  if (cb.resultCode !== 0 && sp.status !== StayPaymentStatus.PENDING) return "ALREADY_FINAL";
  // W6c: inside the prompt window a timeout-type failure is provisional; the prompt may still be answered.
  if (isProvisionalFailure(cb.resultCode, sp.createdAt)) {
    await recordEarlyResult(sp.id, cb.resultCode, cb.resultDesc);
    recordMpesaResult("stay", cb.resultCode, false);
    logger.info(log, "[stay-pay] early failure inside the prompt window; payment stays PENDING");
    return "PENDING_EARLY_RESULT";
  }
  if (cb.resultCode !== 0 && opts.trusted) {
    await failStayPayment(sp.id, cb.resultCode, "CALLBACK", cb.resultDesc);
    return "FAILED";
  }
  const q = await queryStkStatus(cb.checkoutRequestId);
  if (q.kind === "INDETERMINATE") return "PENDING_QUERY_INDETERMINATE";
  if (cb.resultCode !== 0) {
    if (q.resultCode !== 0) {
      await failStayPayment(sp.id, q.resultCode, "CALLBACK_CONFIRMED_BY_QUERY", q.resultDesc);
      return "FAILED";
    }
    return "PENDING_RESULT_UNCONFIRMED";
  }
  if (q.resultCode !== 0) {
    if (sp.status === StayPaymentStatus.PENDING) await failStayPayment(sp.id, q.resultCode, "QUERY_CONTRADICTS_CALLBACK", q.resultDesc);
    logger.warn(log, "[stay-pay] success callback not confirmed by query");
    return "FAILED_QUERY_NOT_CONFIRMED";
  }
  if (cb.amount === null) {
    logger.warn(log, "[stay-pay] verified success without an amount; left for an admin");
    await prisma.auditLog.create({ data: { actorId: null, action: "STAY_PAYMENT_AMOUNT_MISSING", targetType: "STAY_PAYMENT", targetId: sp.id, metadata: { checkoutRequestId: cb.checkoutRequestId } } });
    return "FAILED_AMOUNT_MISMATCH";
  }
  const out = await settleStayPayment(sp.id, cb.receipt, cb.amount, opts.trusted ? "CALLBACK" : "LEGACY_CALLBACK");
  if (out !== "ALREADY_FINAL") recordMpesaResult("stay", 0, true);
  return out === "ALREADY_FINAL" ? "ALREADY_FINAL" : "ACTIVATED";
}

/**
 * H-037 (A-59): a callback whose CheckoutRequestID matches no package payment and no stay payment. If it reports a
 * success with a receipt, money arrived: verified with STK Query, it posts Dr 1100 · Cr 2400 (suspense) with a
 * refund-queue item "Unmatched — identify or refund", and super admins are told. Failures are only logged. A replay
 * (same CheckoutRequestID or receipt) creates nothing more.
 */
export async function recordUnmatchedPayment(cb: ExtractedCallback): Promise<CallbackOutcome> {
  const log = { checkoutRequestId: cb.checkoutRequestId, resultCode: cb.resultCode, receipt: mask(cb.receipt), phone: mask(cb.phone) };
  if (cb.resultCode !== 0 || !cb.receipt || cb.amount === null || cb.amount <= 0) {
    logger.warn(log, "[mpesa] callback for an unknown payment (not a success); logged only");
    return "UNKNOWN_PAYMENT";
  }
  const key = `unmatched:${cb.checkoutRequestId}`;
  if (await prisma.ledgerTransaction.findUnique({ where: { idempotencyKey: key }, select: { id: true } })) return "ALREADY_FINAL";
  const q = await queryStkStatus(cb.checkoutRequestId);
  if (q.kind === "INDETERMINATE" || q.resultCode !== 0) {
    logger.warn({ ...log, query: q.kind === "RESULT" ? q.resultCode : q.reason }, "[mpesa] unmatched success not confirmed by STK Query; nothing posted");
    return q.kind === "INDETERMINATE" ? "PENDING_QUERY_INDETERMINATE" : "FAILED_QUERY_NOT_CONFIRMED";
  }
  const amount = cb.amount;
  try {
    await prisma.$transaction(async (tx) => {
      const item = await tx.refundPayout.create({ data: { phone: cb.phone, amountKes: amount, source: "SUSPENSE", reason: `Unmatched — identify or refund (M-PESA receipt ${cb.receipt})` } });
      await postTransaction(tx, {
        kind: "UNMATCHED_PAYMENT_SUSPENSE",
        idempotencyKey: key,
        refundPayoutId: item.id,
        memo: `Unmatched M-PESA payment, receipt ${cb.receipt}`,
        lines: [
          { code: "1100", debit: amount },
          { code: "2400", credit: amount },
        ],
      });
      await tx.auditLog.create({ data: { actorId: null, action: "UNMATCHED_PAYMENT_SUSPENSE", targetType: "REFUND_PAYOUT", targetId: item.id, metadata: { amountKes: amount, checkoutRequestId: cb.checkoutRequestId } } });
      const admins = await tx.user.findMany({ where: { role: "SUPER_ADMIN", isBanned: false }, select: { id: true } });
      if (admins.length)
        await tx.notification.createMany({ data: admins.map((a) => ({ userId: a.id, title: "Unmatched M-PESA payment", body: `${kes(amount)} arrived for no known booking or package (receipt ${cb.receipt}). Identify it or refund it from the refund queue.`, link: "/dashboard/super/finance/suspense" })) });
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return "ALREADY_FINAL"; // a concurrent replay posted it first
    throw e;
  }
  logger.warn({ ...log, amountKes: amount }, "[mpesa] unmatched payment posted to suspense");
  return "ACTIVATED";
}

/**
 * Lost callbacks and provisional failures: prompts with no final result after the prompt window are asked again
 * (query 0 → settled for the amount requested; non-zero → failed; still processing → left PENDING).
 */
export async function reconcileStayPayments(opts: { olderThanMs?: number; limit?: number } = {}) {
  const pending = await prisma.stayPayment.findMany({
    where: { status: StayPaymentStatus.PENDING, checkoutRequestId: { not: null }, createdAt: { lt: new Date(Date.now() - (opts.olderThanMs ?? STK_PROMPT_WINDOW_MS)) } },
    orderBy: { createdAt: "asc" },
    take: opts.limit ?? 50,
  });
  const summary = { checked: pending.length, settled: 0, failed: 0, stillPending: 0 };
  for (const p of pending) {
    const q = await queryStkStatus(p.checkoutRequestId!);
    if (q.kind === "INDETERMINATE") summary.stillPending++;
    else if (q.resultCode === 0) {
      if ((await settleStayPayment(p.id, null, p.amountKes, "RECONCILE")) !== "ALREADY_FINAL") summary.settled++;
    } else if (await failStayPayment(p.id, q.resultCode, "RECONCILE", q.resultDesc)) summary.failed++;
  }
  if (summary.checked) logger.info(summary, "[stay-pay] reconcile run");
  return summary;
}

/** Text for the guest-facing notification when a pay-now booking is accepted. */
export function payNowAcceptedText(totalKes: number) {
  return `The host accepted. Pay ${kes(totalKes)} with M-PESA from your trip page within ${formatHours(currentRules().bnb.timing.paymentHours)}. CribSpot holds the money until your stay.`;
}
