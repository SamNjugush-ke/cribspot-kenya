// backend/src/modules/payments/mpesaCallback.service.ts — M-PESA result handling (T-021, HIGH-STAKES).
//
// Rules (approved design, CLAUDE.md §20 T-021):
//  - A payment becomes SUCCESS only after the STK Query API returns ResultCode 0, and only
//    when the callback Amount equals payment.amount.
//  - SUCCESS + receipt + package activation/extension happen in ONE transaction, guarded by a
//    conditional update that must change exactly one row; duplicates are no-ops.
//  - Non-zero result → FAILED (conditional, from PENDING only). On a legacy (untrusted) path the
//    failure must be confirmed by the STK Query API.
//  - Amount mismatch, or a query that contradicts a success callback → FAILED + AuditLog reason.
//  - Query unreachable/indeterminate → the payment stays PENDING; reconcilePendingPayments()
//    asks again later; the existing 30-minute TTL expiry still applies.
//  - Recovery (W1-15, H-020): a payment FAILED for a query-based reason (QUERY_NOT_CONFIRMED,
//    RECONCILE_QUERY_RESULT) moves FAILED → SUCCESS when a later success callback is confirmed by
//    the STK Query (0) and its Amount matches; conditional update + activation + AuditLog
//    PAYMENT_RECOVERED in one transaction. Trusted failure callbacks are never recovered.
//  - Logs never contain a full phone number or receipt (SC-11).
import { redeemCouponInTx, releaseFinishedReservations } from "../coupons/coupon.service";
import { PaymentProvider, PaymentStatus, Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import { isProvisionalFailure, queryStkStatus, STK_PROMPT_WINDOW_MS, type StkQueryResult } from "../../utils/mpesa";
import { logger } from "../../lib/logger";
import type { StkCallbackBody } from "./mpesaCallback.schemas";
import { postTransaction } from "../ledger/ledger.service";
import { processStayStkCallback, recordUnmatchedPayment } from "../stays/stayPayment.service";
import { recordMpesaResult } from "../../lib/observability/metrics";

export type CallbackOutcome =
  | "PENDING_EARLY_RESULT"
  | "ACTIVATED"
  | "RECOVERED"
  | "ALREADY_FINAL"
  | "UNKNOWN_PAYMENT"
  | "FAILED"
  | "FAILED_AMOUNT_MISMATCH"
  | "FAILED_QUERY_NOT_CONFIRMED"
  | "PENDING_QUERY_INDETERMINATE"
  | "PENDING_RESULT_UNCONFIRMED";

export type ExtractedCallback = {
  checkoutRequestId: string;
  resultCode: number;
  resultDesc: string;
  amount: number | null;
  receipt: string | null;
  phone: string | null;
};

/** "***" + last 3 characters; never the full value. */
export function mask(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = String(value);
  return v.length <= 3 ? "***" : `***${v.slice(-3)}`;
}

export function extractCallback(body: StkCallbackBody): ExtractedCallback {
  const cb = body.Body.stkCallback;
  const items = cb.CallbackMetadata?.Item ?? [];
  const get = (name: string) => items.find((i) => i.Name === name)?.Value;
  const amountRaw = get("Amount");
  const amount = amountRaw === undefined ? null : Number(amountRaw);
  const receipt = get("MpesaReceiptNumber");
  const phone = get("PhoneNumber");
  return {
    checkoutRequestId: cb.CheckoutRequestID,
    resultCode: Number(cb.ResultCode),
    resultDesc: cb.ResultDesc,
    amount: amount !== null && Number.isFinite(amount) ? amount : null,
    receipt: receipt === undefined ? null : String(receipt),
    phone: phone === undefined ? null : String(phone),
  };
}

/**
 * Package activation for a successful payment, inside the caller's transaction.
 * Semantics unchanged from the pre-T-021 code: extend the target subscription when the
 * payment names one (owned by the payer), otherwise create a new subscription row.
 */
async function activateInTx(
  tx: Prisma.TransactionClient,
  payment: { id: string; userId: string; targetSubscriptionId: string | null },
  plan: {
    id: string;
    durationInDays: number;
    totalListings: number;
    featuredListings: number;
    stayListings: number;
    stayFeatured: number;
  }
) {
  const now = new Date();
  const ms = plan.durationInDays * 24 * 60 * 60 * 1000;

  if (payment.targetSubscriptionId) {
    const sub = await tx.subscription.findUnique({ where: { id: payment.targetSubscriptionId } });
    if (!sub || sub.userId !== payment.userId) {
      logger.warn({ paymentId: payment.id }, "[payments] target subscription missing or not owned by the payer; not extended");
      return;
    }
    const base = sub.expiresAt && sub.expiresAt > now ? sub.expiresAt : now;
    await tx.subscription.update({
      where: { id: sub.id },
      data: {
        planId: plan.id,
        startedAt: sub.startedAt ?? now,
        expiresAt: new Date(base.getTime() + ms),
        remainingListings: (sub.remainingListings ?? 0) + plan.totalListings,
        remainingFeatured: (sub.remainingFeatured ?? 0) + plan.featuredListings,
        remainingStayListings: (sub.remainingStayListings ?? 0) + plan.stayListings,
        remainingStayFeatured: (sub.remainingStayFeatured ?? 0) + plan.stayFeatured,
        isActive: true,
      },
    });
    return;
  }

  await tx.subscription.create({
    data: {
      userId: payment.userId,
      planId: plan.id,
      startedAt: now,
      expiresAt: new Date(now.getTime() + ms),
      remainingListings: plan.totalListings,
      remainingFeatured: plan.featuredListings,
      remainingStayListings: plan.stayListings,
      remainingStayFeatured: plan.stayFeatured,
      isActive: true,
    },
  });
}

/** W6 (spec §4): package payments are CribSpot revenue from now on (not a backfill of older payments). */
async function postPackageRevenue(tx: Prisma.TransactionClient, payment: { id: string; amount: number }) {
  if (payment.amount <= 0) return;
  await postTransaction(tx, {
    kind: "PACKAGE_PAYMENT",
    idempotencyKey: `package:${payment.id}`,
    paymentId: payment.id,
    lines: [
      { code: "1200", debit: payment.amount },
      { code: "4000", credit: payment.amount },
    ],
  });
}

/**
 * PENDING (or EXPIRED: a late success after the 30-minute TTL still activates, as before)
 * → SUCCESS, with the receipt and the activation in the same transaction.
 * Returns false when another request already finalised the payment.
 */
export async function completeSuccessfulPayment(paymentId: string, receipt: string | null): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id: paymentId, status: { in: [PaymentStatus.PENDING, PaymentStatus.EXPIRED] } },
      data: { status: PaymentStatus.SUCCESS, ...(receipt ? { transactionCode: receipt } : {}) },
    });
    if (count !== 1) return false;
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { plan: true } });
    await activateInTx(tx, payment, payment.plan);
    await redeemCouponInTx(tx, paymentId); // §16.7: same transaction as activation
    await postPackageRevenue(tx, payment); // W6 (§4): Dr 1200 operating cash · Cr 4000 package revenue
    return true;
  });
}

/** Failure reasons that came from the STK Query (not from M-PESA itself): recoverable. */
export const RECOVERABLE_FAILURE_REASONS = ["QUERY_NOT_CONFIRMED", "RECONCILE_QUERY_RESULT"] as const;

/** True when the payment was marked FAILED for a query-based (recoverable) reason. */
async function failedForRecoverableReason(paymentId: string): Promise<boolean> {
  const entries = await prisma.auditLog.findMany({
    where: { action: "PAYMENT_MARKED_FAILED", targetType: "PAYMENT", targetId: paymentId },
    select: { metadata: true },
  });
  return entries.some((e) => {
    const reason = (e.metadata as { reason?: unknown } | null)?.reason;
    return typeof reason === "string" && (RECOVERABLE_FAILURE_REASONS as readonly string[]).includes(reason);
  });
}

/**
 * FAILED → SUCCESS (conditional: exactly one row), with the receipt, the activation and an
 * AuditLog PAYMENT_RECOVERED entry, all in one transaction. False if it was not FAILED any more.
 */
export async function recoverFailedPayment(paymentId: string, receipt: string | null): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id: paymentId, status: PaymentStatus.FAILED },
      data: { status: PaymentStatus.SUCCESS, ...(receipt ? { transactionCode: receipt } : {}) },
    });
    if (count !== 1) return false;
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { plan: true } });
    await activateInTx(tx, payment, payment.plan);
    await redeemCouponInTx(tx, paymentId); // §16.7: same transaction as activation
    await postPackageRevenue(tx, payment); // W6 (§4): Dr 1200 operating cash · Cr 4000 package revenue
    await tx.auditLog.create({
      data: {
        actorId: null,
        action: "PAYMENT_RECOVERED",
        targetType: "PAYMENT",
        targetId: paymentId,
        metadata: { reason: "LATE_SUCCESS_CONFIRMED_BY_QUERY" } as Prisma.InputJsonValue,
      },
    });
    return true;
  });
}

type MpesaResult = { code: number | null; desc?: string | null; via: string };

/** PENDING → FAILED (conditional), with M-PESA's answer stored (A-60) and an AuditLog entry when a reason is given. */
async function failPayment(paymentId: string, audit?: { reason: string; metadata: Record<string, unknown> } | null, result?: MpesaResult) {
  const { count } = await prisma.payment.updateMany({
    where: { id: paymentId, status: PaymentStatus.PENDING },
    data: { status: PaymentStatus.FAILED, ...(result ? { resultCode: result.code, resultDesc: result.desc?.slice(0, 300) ?? null, resultVia: result.via } : {}) },
  });
  if (count === 1) recordMpesaResult("package", result?.code ?? null, true); // W7-4 metrics
  if (count === 1) await releaseFinishedReservations(); // §16.7: the coupon reservation ends with the payment
  if (count === 1 && audit) {
    await prisma.auditLog.create({
      data: {
        actorId: null,
        action: "PAYMENT_MARKED_FAILED",
        targetType: "PAYMENT",
        targetId: paymentId,
        metadata: { reason: audit.reason, ...audit.metadata } as Prisma.InputJsonValue,
      },
    });
  }
  return count === 1;
}

export async function processStkCallback(
  body: StkCallbackBody,
  opts: { trusted: boolean }
): Promise<CallbackOutcome> {
  const cb = extractCallback(body);
  const log = { checkoutRequestId: cb.checkoutRequestId, resultCode: cb.resultCode, trusted: opts.trusted, receipt: mask(cb.receipt), phone: mask(cb.phone) };

  const payment = await prisma.payment.findFirst({
    where: { provider: PaymentProvider.MPESA, externalRef: cb.checkoutRequestId },
  });
  if (!payment) {
    // W6: the same till collects pay-now bookings; their prompts are StayPayment rows.
    const stay = await processStayStkCallback(cb, opts);
    if (stay) return stay;
    // H-037 (A-59): money that matches nothing is never ignored — verified, then held in suspense for a refund.
    return recordUnmatchedPayment(cb);
  }
  if (payment.status === PaymentStatus.FAILED && cb.resultCode === 0 && (await failedForRecoverableReason(payment.id))) {
    return tryRecover(payment, cb, log);
  }
  if (payment.status === PaymentStatus.SUCCESS || payment.status === PaymentStatus.FAILED) {
    logger.info({ ...log, paymentId: payment.id }, "[mpesa] duplicate callback ignored");
    return "ALREADY_FINAL";
  }

  // A-60: inside the prompt window a timeout-type failure is provisional; the prompt may still be answered.
  if (isProvisionalFailure(cb.resultCode, payment.createdAt)) {
    await prisma.payment.updateMany({
      where: { id: payment.id, status: PaymentStatus.PENDING },
      data: { earlyResultCode: cb.resultCode, earlyResultDesc: cb.resultDesc?.slice(0, 300) ?? null, earlyResultAt: new Date() },
    });
    recordMpesaResult("package", cb.resultCode, false);
    logger.info({ ...log, paymentId: payment.id, resultDesc: cb.resultDesc }, "[mpesa] early failure inside the prompt window; payment stays PENDING");
    return "PENDING_EARLY_RESULT";
  }

  // Failure reported on the secret-token path: trusted, no query needed.
  if (cb.resultCode !== 0 && opts.trusted) {
    await failPayment(payment.id, null, { code: cb.resultCode, desc: cb.resultDesc, via: "CALLBACK" });
    logger.info({ ...log, paymentId: payment.id }, "[mpesa] payment failed (callback)");
    return "FAILED";
  }

  const query: StkQueryResult = await queryStkStatus(cb.checkoutRequestId);
  if (query.kind === "INDETERMINATE") {
    logger.warn({ ...log, paymentId: payment.id, query: query.reason }, "[mpesa] STK query indeterminate; payment stays PENDING");
    return "PENDING_QUERY_INDETERMINATE";
  }

  if (cb.resultCode !== 0) {
    // Untrusted (legacy path) failure: only the query can confirm it.
    if (query.resultCode !== 0) {
      await failPayment(payment.id, null, { code: query.resultCode, desc: query.resultDesc, via: "CALLBACK_CONFIRMED_BY_QUERY" });
      logger.info({ ...log, paymentId: payment.id, queryResultCode: query.resultCode }, "[mpesa] payment failed (confirmed by query)");
      return "FAILED";
    }
    logger.warn({ ...log, paymentId: payment.id }, "[mpesa] failure callback contradicted by query; payment stays PENDING");
    return "PENDING_RESULT_UNCONFIRMED";
  }

  if (query.resultCode !== 0) {
    await failPayment(payment.id, {
      reason: "QUERY_NOT_CONFIRMED",
      metadata: { callbackResultCode: cb.resultCode, queryResultCode: query.resultCode, trusted: opts.trusted },
    }, { code: query.resultCode, desc: query.resultDesc, via: "QUERY_CONTRADICTS_CALLBACK" });
    logger.warn({ ...log, paymentId: payment.id, queryResultCode: query.resultCode }, "[mpesa] success callback not confirmed by query; FAILED");
    return "FAILED_QUERY_NOT_CONFIRMED";
  }

  if (cb.amount === null || cb.amount !== payment.amount) {
    await failPayment(payment.id, {
      reason: "AMOUNT_MISMATCH",
      metadata: { expectedAmount: payment.amount, callbackAmount: cb.amount, trusted: opts.trusted },
    });
    logger.warn({ ...log, paymentId: payment.id, expectedAmount: payment.amount, callbackAmount: cb.amount }, "[mpesa] amount mismatch; FAILED");
    return "FAILED_AMOUNT_MISMATCH";
  }

  const activated = await completeSuccessfulPayment(payment.id, cb.receipt);
  if (activated) recordMpesaResult("package", 0, true);
  logger.info({ ...log, paymentId: payment.id, activated }, activated ? "[mpesa] payment SUCCESS; package activated" : "[mpesa] already finalised");
  return activated ? "ACTIVATED" : "ALREADY_FINAL";
}

/** A late success callback for a payment FAILED by a query-based reason (see header). */
async function tryRecover(
  payment: { id: string; amount: number },
  cb: ExtractedCallback,
  log: Record<string, unknown>
): Promise<CallbackOutcome> {
  const query = await queryStkStatus(cb.checkoutRequestId);
  if (query.kind !== "RESULT" || query.resultCode !== 0) {
    logger.warn({ ...log, paymentId: payment.id }, "[mpesa] late success on a FAILED payment not confirmed by query; stays FAILED");
    return "ALREADY_FINAL";
  }
  if (cb.amount === null || cb.amount !== payment.amount) {
    logger.warn({ ...log, paymentId: payment.id, expectedAmount: payment.amount, callbackAmount: cb.amount }, "[mpesa] late success amount mismatch; stays FAILED");
    return "ALREADY_FINAL";
  }
  const recovered = await recoverFailedPayment(payment.id, cb.receipt);
  logger.info({ ...log, paymentId: payment.id, recovered }, recovered ? "[mpesa] FAILED payment recovered; package activated" : "[mpesa] already finalised");
  return recovered ? "RECOVERED" : "ALREADY_FINAL";
}

/**
 * Lost-callback recovery (single-runner job): re-queries PENDING M-PESA payments older than
 * `olderThanMs`. Query 0 → SUCCESS + activation (the amount is the one this server requested);
 * non-zero → FAILED with an AuditLog reason; indeterminate → left PENDING.
 */
export async function reconcilePendingPayments(opts: { olderThanMs?: number; limit?: number } = {}) {
  const olderThan = new Date(Date.now() - (opts.olderThanMs ?? STK_PROMPT_WINDOW_MS)); // A-60: from the end of the prompt window
  const pending = await prisma.payment.findMany({
    where: { provider: PaymentProvider.MPESA, status: PaymentStatus.PENDING, externalRef: { not: null }, createdAt: { lt: olderThan } },
    orderBy: { createdAt: "asc" },
    take: opts.limit ?? 50,
  });
  const summary = { checked: pending.length, activated: 0, failed: 0, stillPending: 0 };
  for (const p of pending) {
    const query = await queryStkStatus(p.externalRef as string);
    if (query.kind === "INDETERMINATE") {
      summary.stillPending += 1;
    } else if (query.resultCode === 0) {
      if (await completeSuccessfulPayment(p.id, null)) summary.activated += 1;
    } else if (await failPayment(p.id, { reason: "RECONCILE_QUERY_RESULT", metadata: { queryResultCode: query.resultCode } }, { code: query.resultCode, desc: query.resultDesc, via: "RECONCILE" })) {
      summary.failed += 1;
    }
  }
  if (summary.checked) logger.info(summary, "[mpesa] reconcile run");
  return summary;
}
