-- §16.7 (A-34, T-057): coupons with limits, redemptions and payment price snapshot. Additive.

-- CreateEnum
CREATE TYPE "CouponRedemptionStatus" AS ENUM ('RESERVED', 'REDEEMED', 'RELEASED');



-- AlterTable
ALTER TABLE "Coupon" ADD COLUMN     "appliesToAllPlans" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "maxRedemptions" INTEGER,
ADD COLUMN     "perUserLimit" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "couponId" TEXT,
ADD COLUMN     "discountKes" INTEGER,
ADD COLUMN     "listPriceKes" INTEGER;

-- CreateTable
CREATE TABLE "CouponRedemption" (
    "id" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "discountKes" INTEGER NOT NULL,
    "status" "CouponRedemptionStatus" NOT NULL DEFAULT 'RESERVED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CouponRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CouponRedemption_paymentId_key" ON "CouponRedemption"("paymentId");

-- CreateIndex
CREATE INDEX "CouponRedemption_couponId_status_idx" ON "CouponRedemption"("couponId", "status");

-- CreateIndex
CREATE INDEX "CouponRedemption_userId_couponId_idx" ON "CouponRedemption"("userId", "couponId");

-- AddForeignKey
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Exactly one of percentOff (1–100) or amountOff (≥ 1). Fail closed: stop if an existing coupon violates it.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Coupon"
    WHERE NOT (("percentOff" IS NOT NULL AND "amountOff" IS NULL AND "percentOff" BETWEEN 1 AND 100)
            OR ("amountOff" IS NOT NULL AND "percentOff" IS NULL AND "amountOff" >= 1))
  ) THEN
    RAISE EXCEPTION 'T-057: a Coupon has no valid discount (exactly one of percentOff 1-100 or amountOff >= 1 is required)';
  END IF;
END $$;

ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_one_valid_discount" CHECK (
  ("percentOff" IS NOT NULL AND "amountOff" IS NULL AND "percentOff" BETWEEN 1 AND 100)
  OR ("amountOff" IS NOT NULL AND "percentOff" IS NULL AND "amountOff" >= 1)
);
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_limits_positive" CHECK (("maxRedemptions" IS NULL OR "maxRedemptions" >= 1) AND "perUserLimit" >= 1);
