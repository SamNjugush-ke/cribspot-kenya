// §16.7 (A-34, T-057): coupons. Rules live here (SC-7); the price is computed only on the server.
//   payable = max(1, ceil(listPrice − discount)); a percentage discount = listPrice × percent ÷ 100.
//   A coupon never makes a package free.
// Validity (at quote and at payment start): active; within its dates; the plan is eligible (or the
// coupon applies to all plans); redemptions in use (REDEEMED, or RESERVED while the payment is still
// PENDING) < maxRedemptions; the user's own < perUserLimit.
// Lifecycle: RESERVED with the PENDING payment (coupon row locked, same transaction) → REDEEMED with
// activation (same transaction) → RELEASED when the payment ends FAILED or EXPIRED.
import { currentRules } from "../settings/platformRules";
import { CouponRedemptionStatus, PaymentStatus, Prisma, type Coupon } from "@prisma/client";
import prisma from "../../utils/prisma";

type Tx = Prisma.TransactionClient;

export type CouponErrorCode =
  | "COUPON_NOT_FOUND"
  | "COUPON_INACTIVE"
  | "COUPON_NOT_STARTED"
  | "COUPON_EXPIRED"
  | "COUPON_NOT_FOR_PLAN"
  | "COUPON_LIMIT_REACHED"
  | "COUPON_USER_LIMIT_REACHED";

const MESSAGES: Record<CouponErrorCode, string> = {
  COUPON_NOT_FOUND: "This coupon code does not exist.",
  COUPON_INACTIVE: "This coupon is no longer active.",
  COUPON_NOT_STARTED: "This coupon cannot be used yet.",
  COUPON_EXPIRED: "This coupon has expired.",
  COUPON_NOT_FOR_PLAN: "This coupon does not apply to this package.",
  COUPON_LIMIT_REACHED: "This coupon has been fully used.",
  COUPON_USER_LIMIT_REACHED: "You have already used this coupon.",
};

export class CouponError extends Error {
  constructor(public code: CouponErrorCode) {
    super(MESSAGES[code]);
  }
}

export const normalizeCouponCode = (code: string) => code.trim().toUpperCase();

/** The price rule (pure). */
export function priceWithCoupon(listPriceKes: number, c: Pick<Coupon, "percentOff" | "amountOff"> | null) {
  if (!c) return { listPriceKes, discountKes: 0, payableKes: listPriceKes };
  const discount = c.percentOff != null ? (listPriceKes * c.percentOff) / 100 : c.amountOff ?? 0;
  const payableKes = Math.max(currentRules().coupons.priceFloorKes, Math.ceil(listPriceKes - discount)); // W5b (SC-21): coupons.priceFloorKes
  return { listPriceKes, discountKes: listPriceKes - payableKes, payableKes };
}

/** Redemptions that count against limits: REDEEMED, or RESERVED while the payment is PENDING. */
const inUse = (extra: Prisma.CouponRedemptionWhereInput): Prisma.CouponRedemptionWhereInput => ({
  ...extra,
  OR: [{ status: CouponRedemptionStatus.REDEEMED }, { status: CouponRedemptionStatus.RESERVED, payment: { status: PaymentStatus.PENDING } }],
});

/** Validates a coupon for this user and plan; with `lock`, the coupon row is locked until the transaction ends. */
export async function checkCoupon(tx: Tx, input: { code: string; userId: string; planId: string; lock?: boolean; now?: Date }): Promise<Coupon> {
  const code = normalizeCouponCode(input.code);
  if (input.lock) await tx.$queryRaw`SELECT "id" FROM "Coupon" WHERE "code" = ${code} FOR UPDATE`;
  const c = await tx.coupon.findUnique({ where: { code }, include: { applicablePlans: { select: { subscriptionPlanId: true } } } });
  if (!c) throw new CouponError("COUPON_NOT_FOUND");
  const now = input.now ?? new Date();
  if (!c.isActive) throw new CouponError("COUPON_INACTIVE");
  if (c.startsAt > now) throw new CouponError("COUPON_NOT_STARTED");
  if (c.endsAt && c.endsAt < now) throw new CouponError("COUPON_EXPIRED");
  if (!c.appliesToAllPlans && !c.applicablePlans.some((p) => p.subscriptionPlanId === input.planId)) throw new CouponError("COUPON_NOT_FOR_PLAN");
  if (c.maxRedemptions != null && (await tx.couponRedemption.count({ where: inUse({ couponId: c.id }) })) >= c.maxRedemptions) {
    throw new CouponError("COUPON_LIMIT_REACHED");
  }
  if ((await tx.couponRedemption.count({ where: inUse({ couponId: c.id, userId: input.userId }) })) >= c.perUserLimit) {
    throw new CouponError("COUPON_USER_LIMIT_REACHED");
  }
  return c;
}

export function couponSummary(c: Coupon) {
  return { code: c.code, description: c.description, percentOff: c.percentOff, amountOff: c.amountOff };
}

/** POST /api/payments/quote: list price, discount and payable for this user (no reservation). */
export async function quote(input: { userId: string; planId: string; listPriceKes: number; couponCode?: string | null }) {
  if (!input.couponCode) return { ...priceWithCoupon(input.listPriceKes, null), coupon: null };
  const c = await prisma.$transaction((tx) => checkCoupon(tx, { code: input.couponCode!, userId: input.userId, planId: input.planId }));
  return { ...priceWithCoupon(input.listPriceKes, c), coupon: couponSummary(c) };
}

/** Same transaction as payment SUCCESS + activation: the reservation becomes a redemption. */
export async function redeemCouponInTx(tx: Tx, paymentId: string) {
  await tx.couponRedemption.updateMany({
    where: { paymentId, status: { not: CouponRedemptionStatus.REDEEMED } },
    data: { status: CouponRedemptionStatus.REDEEMED },
  });
}

/** Releases every reservation whose payment ended FAILED or EXPIRED (idempotent). */
export async function releaseFinishedReservations(client: Tx | typeof prisma = prisma) {
  const r = await client.couponRedemption.updateMany({
    where: { status: CouponRedemptionStatus.RESERVED, payment: { status: { in: [PaymentStatus.FAILED, PaymentStatus.EXPIRED] } } },
    data: { status: CouponRedemptionStatus.RELEASED },
  });
  return r.count;
}
