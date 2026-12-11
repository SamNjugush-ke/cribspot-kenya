-- CreateEnum
CREATE TYPE "FeeType" AS ENUM ('PERCENT', 'FLAT', 'RANGES');

-- CreateEnum
CREATE TYPE "StayPaymentStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "RefundSource" AS ENUM ('CANCELLATION', 'SUSPENSE', 'DISPUTE');

-- CreateEnum
CREATE TYPE "RefundPayoutStatus" AS ENUM ('DUE', 'PAID');

-- CreateEnum
CREATE TYPE "PayoutMethodType" AS ENUM ('MPESA', 'BANK');

-- CreateEnum
CREATE TYPE "NameCheckStatus" AS ENUM ('NOT_NEEDED', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "WithdrawalStatus" AS ENUM ('REQUESTED', 'APPROVED', 'PROCESSING', 'PAID', 'FAILED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayoutProviderKind" AS ENUM ('MANUAL', 'MPESA_B2C');

-- AlterTable
ALTER TABLE "Reservation" ADD COLUMN     "collectedViaCribSpot" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "feeScheduleId" TEXT,
ADD COLUMN     "hostNetKes" INTEGER,
ADD COLUMN     "platformFeeKes" INTEGER,
ADD COLUMN     "releaseAt" TIMESTAMP(3),
ADD COLUMN     "releasedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "FeeSchedule" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "type" "FeeType" NOT NULL,
    "percentBp" INTEGER,
    "flatKes" INTEGER,
    "bands" JSONB,
    "minFeeKes" INTEGER,
    "maxFeeKes" INTEGER,
    "reason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeeSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StayPayment" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "amountKes" INTEGER NOT NULL,
    "phone" TEXT NOT NULL,
    "status" "StayPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "idempotencyKey" TEXT NOT NULL,
    "checkoutRequestId" TEXT,
    "merchantRequestId" TEXT,
    "receipt" TEXT,
    "resultCode" INTEGER,
    "failureReason" TEXT,
    "disposition" TEXT,
    "suspenseReason" TEXT,
    "callbackAmountKes" INTEGER,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StayPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundPayout" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT,
    "stayPaymentId" TEXT,
    "guestId" TEXT,
    "phone" TEXT,
    "amountKes" INTEGER NOT NULL,
    "source" "RefundSource" NOT NULL,
    "status" "RefundPayoutStatus" NOT NULL DEFAULT 'DUE',
    "reason" TEXT NOT NULL,
    "reference" TEXT,
    "amountSentKes" INTEGER,
    "chargesKes" INTEGER,
    "sentAt" TIMESTAMP(3),
    "processedById" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RefundPayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HostPayoutMethod" (
    "id" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "type" "PayoutMethodType" NOT NULL,
    "accountName" TEXT NOT NULL,
    "mpesaPhone" TEXT,
    "bankName" TEXT,
    "bankBranch" TEXT,
    "accountNumberEnc" TEXT,
    "accountLast4" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "nameCheck" "NameCheckStatus" NOT NULL DEFAULT 'NOT_NEEDED',
    "nameCheckedById" TEXT,
    "nameCheckedAt" TIMESTAMP(3),
    "usableFrom" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostPayoutMethod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Withdrawal" (
    "id" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "amountKes" INTEGER NOT NULL,
    "payoutMethodId" TEXT NOT NULL,
    "methodSnapshot" JSONB NOT NULL,
    "status" "WithdrawalStatus" NOT NULL DEFAULT 'REQUESTED',
    "provider" "PayoutProviderKind" NOT NULL DEFAULT 'MANUAL',
    "idempotencyKey" TEXT NOT NULL,
    "reference" TEXT,
    "amountSentKes" INTEGER,
    "chargesKes" INTEGER,
    "sentAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "processedById" TEXT,
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Withdrawal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FeeSchedule_version_key" ON "FeeSchedule"("version");

-- CreateIndex
CREATE UNIQUE INDEX "StayPayment_idempotencyKey_key" ON "StayPayment"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "StayPayment_checkoutRequestId_key" ON "StayPayment"("checkoutRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "StayPayment_receipt_key" ON "StayPayment"("receipt");

-- CreateIndex
CREATE INDEX "StayPayment_reservationId_createdAt_idx" ON "StayPayment"("reservationId", "createdAt");

-- CreateIndex
CREATE INDEX "StayPayment_guestId_createdAt_idx" ON "StayPayment"("guestId", "createdAt");

-- CreateIndex
CREATE INDEX "StayPayment_status_createdAt_idx" ON "StayPayment"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RefundPayout_reference_key" ON "RefundPayout"("reference");

-- CreateIndex
CREATE INDEX "RefundPayout_status_createdAt_idx" ON "RefundPayout"("status", "createdAt");

-- CreateIndex
CREATE INDEX "RefundPayout_reservationId_idx" ON "RefundPayout"("reservationId");

-- CreateIndex
CREATE INDEX "HostPayoutMethod_hostId_active_idx" ON "HostPayoutMethod"("hostId", "active");

-- CreateIndex
CREATE INDEX "HostPayoutMethod_nameCheck_idx" ON "HostPayoutMethod"("nameCheck");

-- CreateIndex
CREATE UNIQUE INDEX "Withdrawal_idempotencyKey_key" ON "Withdrawal"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Withdrawal_reference_key" ON "Withdrawal"("reference");

-- CreateIndex
CREATE INDEX "Withdrawal_hostId_status_idx" ON "Withdrawal"("hostId", "status");

-- CreateIndex
CREATE INDEX "Withdrawal_status_createdAt_idx" ON "Withdrawal"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Reservation_collectedViaCribSpot_releaseAt_idx" ON "Reservation"("collectedViaCribSpot", "releaseAt");

-- AddForeignKey
ALTER TABLE "StayPayment" ADD CONSTRAINT "StayPayment_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- =====================================================================================================
-- W6 pay-now guards (SQL only; never drop them — CLAUDE.md §10).
-- =====================================================================================================
-- One M-PESA prompt in flight per booking.
CREATE UNIQUE INDEX "StayPayment_one_pending_per_reservation" ON "StayPayment" ("reservationId") WHERE "status" = 'PENDING';
ALTER TABLE "StayPayment" ADD CONSTRAINT "StayPayment_amount_positive" CHECK ("amountKes" > 0);
ALTER TABLE "RefundPayout" ADD CONSTRAINT "RefundPayout_amounts" CHECK ("amountKes" > 0 AND ("amountSentKes" IS NULL OR "amountSentKes" = "amountKes") AND ("chargesKes" IS NULL OR "chargesKes" >= 0));
ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_amounts" CHECK ("amountKes" > 0 AND ("amountSentKes" IS NULL OR "amountSentKes" = "amountKes") AND ("chargesKes" IS NULL OR "chargesKes" >= 0));
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_fee_split" CHECK ("platformFeeKes" IS NULL OR ("platformFeeKes" >= 0 AND "hostNetKes" >= 0 AND "platformFeeKes" + "hostNetKes" = "totalKes"));
ALTER TABLE "FeeSchedule" ADD CONSTRAINT "FeeSchedule_values" CHECK (("percentBp" IS NULL OR "percentBp" BETWEEN 0 AND 10000) AND ("flatKes" IS NULL OR "flatKes" >= 0) AND ("minFeeKes" IS NULL OR "minFeeKes" >= 0) AND ("maxFeeKes" IS NULL OR "maxFeeKes" >= 0));
