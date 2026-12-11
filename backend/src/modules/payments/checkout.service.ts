// backend/src/modules/payments/checkout.service.ts — payment idempotency (T-037, R-H8, HIGH-STAKES).
//
// Approved design (19 Nov 2026):
//  - Every checkout attempt carries a client-generated `Idempotency-Key` (a new UUID per
//    "Send prompt" click). The server stores `${userId}:${key}` in the existing unique
//    Payment.idempotencyKey (no migration; rows with the old key format are kept as they are).
//    No header → a server-generated key. A replay of the same key returns the same payment.
//  - Double-submit guard: a PENDING payment of the same user + plan + target created within the
//    last 2 minutes is returned instead of starting another STK push. The check and the insert
//    run under a transaction-scoped advisory lock on (user, plan, target), so two simultaneous
//    clicks cannot both create a payment.
//  - Nothing else blocks a purchase: a plan bought before can be bought again, and a package can
//    be extended any number of times (the former "Payment already completed" short-circuit is gone).
import crypto from "crypto";
import { Prisma, PaymentProvider, PaymentStatus, type Payment } from "@prisma/client";
import prisma from "../../utils/prisma";
import { checkCoupon, priceWithCoupon } from "../coupons/coupon.service";

/** Client keys: 16–128 URL-safe characters (a UUID fits). No colon, so they never collide with old-format keys. */
export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;
export const DOUBLE_SUBMIT_WINDOW_MS = 2 * 60 * 1000;

export type CheckoutReservation =
  | { kind: "NEW"; payment: Payment }
  | { kind: "REPLAY"; payment: Payment }
  | { kind: "REUSED_PENDING"; payment: Payment }
  | { kind: "KEY_CONFLICT" };

export async function reserveCheckoutPayment(input: {
  userId: string;
  planId: string;
  /** The plan's list price (KES); with a coupon the payment's amount is the discounted price (§16.7). */
  amount: number;
  targetSubscriptionId: string | null;
  clientKey: string | null;
  couponCode?: string | null;
}): Promise<CheckoutReservation> {
  const target = input.targetSubscriptionId ?? null;
  const idempotencyKey = `${input.userId}:${input.clientKey ?? `srv-${crypto.randomUUID()}`}`;
  const sameAttempt = (p: Payment) => p.planId === input.planId && (p.targetSubscriptionId ?? null) === target;

  try {
    return await prisma.$transaction(async (tx) => {
      // Serialise attempts for the same (user, plan, target) until this transaction ends.
      const lockKey = `checkout:${input.userId}:${input.planId}:${target ?? "new"}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      const replay = await tx.payment.findUnique({ where: { idempotencyKey } });
      if (replay) return sameAttempt(replay) ? { kind: "REPLAY", payment: replay } : { kind: "KEY_CONFLICT" };

      const recent = await tx.payment.findFirst({
        where: {
          userId: input.userId,
          planId: input.planId,
          targetSubscriptionId: target,
          provider: PaymentProvider.MPESA,
          status: PaymentStatus.PENDING,
          createdAt: { gte: new Date(Date.now() - DOUBLE_SUBMIT_WINDOW_MS) },
        },
        orderBy: { createdAt: "desc" },
      });
      if (recent) return { kind: "REUSED_PENDING", payment: recent };

      // §16.7 (T-057): the coupon is validated with its row locked, and reserved with the payment.
      // A coupon problem throws CouponError and nothing is created.
      const coupon = input.couponCode ? await checkCoupon(tx, { code: input.couponCode, userId: input.userId, planId: input.planId, lock: true }) : null;
      const price = priceWithCoupon(input.amount, coupon);

      const payment = await tx.payment.create({
        data: {
          userId: input.userId,
          planId: input.planId,
          amount: price.payableKes,
          listPriceKes: price.listPriceKes,
          discountKes: price.discountKes,
          couponId: coupon?.id ?? null,
          status: PaymentStatus.PENDING,
          provider: PaymentProvider.MPESA,
          idempotencyKey,
          targetSubscriptionId: target,
        },
      });
      if (coupon) {
        await tx.couponRedemption.create({ data: { couponId: coupon.id, userId: input.userId, paymentId: payment.id, discountKes: price.discountKes } });
      }
      return { kind: "NEW", payment };
    });
  } catch (e) {
    // The same key used concurrently for a different plan/target (a different lock): unique violation.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const existing = await prisma.payment.findUnique({ where: { idempotencyKey } });
      if (existing) return sameAttempt(existing) ? { kind: "REPLAY", payment: existing } : { kind: "KEY_CONFLICT" };
    }
    throw e;
  }
}
