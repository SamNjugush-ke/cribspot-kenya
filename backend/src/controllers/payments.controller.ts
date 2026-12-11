// backend/src/controllers/payments.controller.ts
import { CouponError, releaseFinishedReservations } from "../modules/coupons/coupon.service";
import { errInfo } from "../lib/http/serverError";
import { Request, Response } from "express";
import { logger } from "../lib/logger";
import prisma from "../utils/prisma";
import { PaymentStatus, PaymentProvider } from "@prisma/client";
import { initiateStkPush } from "../utils/mpesa";
import crypto from "crypto";
import { env } from "../config/env";
import { StkCallbackBodySchema } from "../modules/payments/mpesaCallback.schemas";
import { processStkCallback } from "../modules/payments/mpesaCallback.service";
import { IDEMPOTENCY_KEY_RE, reserveCheckoutPayment } from "../modules/payments/checkout.service";
import { serverError } from "../lib/http/serverError";
import { KENYAN_PHONE_HINT, normaliseKenyanMsisdn } from "../lib/phone";

/** W6c: the shared Kenyan mobile standard (src/lib/phone.ts). */
const normalizeMsisdn = (input: string | undefined | null) => normaliseKenyanMsisdn(input ?? "");

/** Helper: initiate STK for an existing payment row */
async function initiateForPayment(args: {
  paymentId: string;
  planId: string;
  amount: number;
  phone: string;
}) {
  const stk = await initiateStkPush({
    paymentId: args.paymentId,
    planId: args.planId,
    amount: args.amount,
    phone: args.phone,
  });

  const providerRef = stk?.CheckoutRequestID ?? stk?.MerchantRequestID ?? null;
  const providerMsg = stk?.CustomerMessage ?? stk?.ResponseDescription ?? undefined;

  return { providerRef, providerMsg };
}

/** Mark a payment as FAILED when STK initiation did not return a providerRef */
async function failPaymentOnNoProviderRef(args: { paymentId: string; providerMsg?: string }) {
  try {
    await prisma.payment.update({
      where: { id: args.paymentId },
      data: { status: PaymentStatus.FAILED },
    });
    await releaseFinishedReservations();
  } catch (e) {
    logger.error({ err: e, paymentId: args.paymentId }, "[payments] failed to mark payment FAILED");
  }

  return {
    message: "STK push failed to start",
    paymentId: args.paymentId,
    providerMsg: args.providerMsg ?? "No provider reference returned",
  };
}

/** ---------------- B1: Init STK payment ---------------- */
/**
 * POST /api/payments/mpesa/init
 * body: { planId: string, phone: string, targetSubscriptionId?: string }
 *
 * targetSubscriptionId:
 * - provided when extending a specific running subscription
 * - omitted when buying a plan fresh (creates a new subscription row on success)
 *
 * Header `Idempotency-Key` (T-037): one per checkout attempt; see modules/payments/checkout.service.ts.
 */
export const initMpesaPayment = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    const { planId, phone, targetSubscriptionId, couponCode } = req.body as {
      planId?: string;
      phone?: string;
      targetSubscriptionId?: string;
      couponCode?: string;
    };

    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const idempotencyHeader = req.get("Idempotency-Key");
    if (idempotencyHeader !== undefined && !IDEMPOTENCY_KEY_RE.test(idempotencyHeader)) {
      return res.status(400).json({ message: "Invalid Idempotency-Key header (16–128 letters, digits, '-' or '_')." });
    }

    if (!planId || !phone) {
      return res.status(400).json({ message: "planId and phone are required" });
    }

    const normalized = normalizeMsisdn(phone);
    if (!normalized) {
      return res.status(400).json({
        message: KENYAN_PHONE_HINT,
      });
    }

    const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
    if (!plan || !plan.isActive) {
      return res.status(404).json({ message: "Plan not found or inactive" });
    }

    // If extending, ensure the subscription exists & belongs to the user before any STK push,
    // so a payment can never succeed without activating (T-021 review, H-020).
    if (targetSubscriptionId) {
      const sub =
        typeof targetSubscriptionId === "string"
          ? await prisma.subscription.findUnique({ where: { id: targetSubscriptionId } })
          : null;
      if (!sub || sub.userId !== userId) {
        return res.status(400).json({
          message: "Invalid targetSubscriptionId (not found or not owned by user)",
        });
      }
    }

    // T-037 (approved design): per-attempt idempotency and a 2-minute double-submit guard.
    let reservation: Awaited<ReturnType<typeof reserveCheckoutPayment>>;
    try {
      reservation = await reserveCheckoutPayment({
        userId,
        planId,
        amount: plan.price,
        targetSubscriptionId: targetSubscriptionId ?? null,
        clientKey: idempotencyHeader ?? null,
        couponCode: couponCode || null,
      });
    } catch (e) {
      // safe: domain error message (CouponError texts are written for end users)
      if (e instanceof CouponError) return res.status(400).json({ message: e.message, code: e.code });
      throw e;
    }

    if (reservation.kind === "KEY_CONFLICT") {
      return res.status(409).json({ message: "This Idempotency-Key was already used for a different purchase." });
    }

    if (reservation.kind === "REPLAY" || reservation.kind === "REUSED_PENDING") {
      const existing = reservation.payment;
      return res.status(200).json({
        message: reservation.kind === "REPLAY" ? "Payment request already received" : "Reused pending payment",
        paymentId: existing.id,
        status: existing.status,
        providerRef: existing.externalRef,
        providerMsg: existing.status === PaymentStatus.PENDING ? "Pending STK already initiated. Check your phone." : undefined,
      });
    }

    const payment = reservation.payment;

    // Initiate STK push for the new payment row. A failed request marks the payment FAILED (502),
    // so the next attempt is not held by the double-submit guard.
    let stkRes: { providerRef: string | null; providerMsg?: string };
    try {
      stkRes = await initiateForPayment({
        paymentId: payment.id,
        planId,
        amount: payment.amount, // the plan price, or the coupon price (§16.7)
        phone: normalized,
      });
    } catch (err: any) {
      logger.error({ paymentId: payment.id, providerStatus: err?.response?.status }, "[initMpesaPayment] STK request failed");
      stkRes = { providerRef: null, providerMsg: "Could not reach M-PESA. Please try again." };
    }

    if (!stkRes.providerRef) {
      const payload = await failPaymentOnNoProviderRef({
        paymentId: payment.id,
        providerMsg: stkRes.providerMsg,
      });
      return res.status(502).json(payload);
    }

    return res.status(201).json({
      message: "STK push initiated",
      paymentId: payment.id,
      providerRef: stkRes.providerRef,
      providerMsg: stkRes.providerMsg,
    });
  } catch (err: any) {
    logger.error({ err: errInfo(err), providerStatus: err?.response?.status }, "[initMpesaPayment] failed");
    return res.status(500).json({ message: "Failed to start payment" });
  }
};

/** ---------------- B2: M-PESA callbacks (T-021) ---------------- */
// Thin handlers: the rules live in modules/payments/mpesaCallback.service.ts (SC-7).
const ACK = { ResultCode: 0, ResultDesc: "Accepted" } as const;

async function handleCallback(req: Request, res: Response, trusted: boolean) {
  const parsed = StkCallbackBodySchema.safeParse(req.body);
  if (!parsed.success) {
    logger.warn({ trusted, bodyKeys: Object.keys(req.body || {}) }, "[mpesa] malformed callback rejected");
    return res.status(400).json({ ResultCode: 1, ResultDesc: "Rejected: malformed callback" });
  }
  try {
    await processStkCallback(parsed.data, { trusted });
  } catch (err) {
    // Acknowledge anyway: the payment stays as it was and the reconcile job re-queries it.
    logger.error({ err, trusted }, "[mpesa] callback processing error");
  }
  return res.json(ACK);
}

function tokenMatches(given: string | undefined): boolean {
  const expected = env.MPESA_CALLBACK_TOKEN;
  if (!expected || !given) return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/** POST /api/payments/mpesa/callback/:token — the secret-token path (trusted channel). */
export const mpesaCallbackWithToken = async (req: Request, res: Response) => {
  if (!tokenMatches(req.params.token)) {
    logger.warn("[mpesa] callback with an unknown token ignored");
    return res.status(404).json({ message: "Not found" });
  }
  return handleCallback(req, res, true);
};

/** POST /api/payments/mpesa/callback and /api/payments/lnm-callback — legacy paths, never trusted alone. */
export const mpesaCallback = async (req: Request, res: Response) => handleCallback(req, res, false);


/** GET /api/payments/mine */
export const getMyPayments = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const payments = await prisma.payment.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      include: { plan: true },
    });

    return res.json(payments);
  } catch (err: any) {
    return serverError(res, "Failed to fetch payments", err);
  }
};

/** ---------------- B3: Admin list payments with filters + {items, meta} ---------------- */
export const listAllPayments = async (req: Request, res: Response) => {
  try {
    const { status, provider, method, from, to, q, take } = req.query as {
      status?: string;
      provider?: string;
      method?: string;
      from?: string;
      to?: string;
      q?: string;
      take?: string;
    };

    const parsedTake = Number.isFinite(Number(take)) ? Number(take) : 200;
    const safeTake = Math.max(1, Math.min(parsedTake, 500));

    const where: any = {};

    if (status && Object.values(PaymentStatus).includes(status as PaymentStatus)) {
      where.status = status;
    }

    const providerRaw =
      typeof provider === "string" && provider.trim()
        ? provider.trim()
        : typeof method === "string"
        ? method.trim()
        : "";

    if (providerRaw && Object.values(PaymentProvider).includes(providerRaw as PaymentProvider)) {
      where.provider = providerRaw;
    }

    if (from || to) {
      where.createdAt = {};
      if (from) {
        const d = new Date(from);
        if (!Number.isNaN(d.getTime())) where.createdAt.gte = d;
      }
      if (to) {
        const d = new Date(to);
        if (!Number.isNaN(d.getTime())) where.createdAt.lte = d;
      }
      if (Object.keys(where.createdAt).length === 0) delete where.createdAt;
    }

    const qStr = typeof q === "string" ? q.trim() : "";
    if (qStr) {
      where.OR = [
        { externalRef: { contains: qStr, mode: "insensitive" } },
        { transactionCode: { contains: qStr, mode: "insensitive" } },
        { user: { email: { contains: qStr, mode: "insensitive" } } },
      ];
    }

    const items = await prisma.payment.findMany({
      where,
      take: safeTake,
      orderBy: { createdAt: "desc" },
      include: {
        plan: true,
        user: { select: { id: true, name: true, email: true } },
      },
    });

    return res.json({ items, meta: { take: safeTake } });
  } catch (err: any) {
    return serverError(res, "Failed to fetch payments", err);
  }
};