-- W3-3 (A-49, §17.4–§17.8): BnB Stays migration B — calendar ledger, reservations, events, disputes,
-- notification outbox, conversation link to reservations. Additive only.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('REQUESTED', 'AWAITING_PAYMENT', 'PAYMENT_SUBMITTED', 'CONFIRMED', 'COMPLETED', 'DECLINED', 'EXPIRED', 'CANCELLATION_REFUND_PENDING', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_HOST', 'CANCELLED_BY_ADMIN', 'NO_SHOW', 'DISPUTED');

-- CreateEnum
CREATE TYPE "StayPaymentMode" AS ENUM ('PAY_NOW', 'PAY_ON_ARRIVAL', 'PAY_AT_CHECKOUT');

-- CreateEnum
CREATE TYPE "CalendarEntryKind" AS ENUM ('RESERVATION', 'HOST_BLOCK');

-- CreateEnum
CREATE TYPE "ReservationActor" AS ENUM ('GUEST', 'HOST', 'ADMIN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "StayPaymentOutcome" AS ENUM ('PAID', 'NOT_PAID', 'PAYMENT_UNCONFIRMED_BY_HOST');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "OutboxChannel" AS ENUM ('IN_APP', 'EMAIL');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "reservationId" TEXT;

-- CreateTable
CREATE TABLE "StayCalendarEntry" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "kind" "CalendarEntryKind" NOT NULL,
    "reservationId" TEXT,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StayCalendarEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reservation" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "checkIn" DATE NOT NULL,
    "checkOut" DATE NOT NULL,
    "nights" INTEGER NOT NULL,
    "guests" INTEGER NOT NULL,
    "status" "ReservationStatus" NOT NULL DEFAULT 'REQUESTED',
    "paymentMode" "StayPaymentMode",
    "nightlyPriceKes" INTEGER NOT NULL,
    "subtotalKes" INTEGER NOT NULL,
    "feesKes" INTEGER NOT NULL,
    "discountsKes" INTEGER NOT NULL,
    "totalKes" INTEGER NOT NULL,
    "chargesSnapshot" JSONB NOT NULL DEFAULT '[]',
    "cancellationPolicy" "CancellationPolicy" NOT NULL,
    "checkInTime" TEXT NOT NULL,
    "checkOutTime" TEXT NOT NULL,
    "paymentInstructions" JSONB,
    "guestMessage" TEXT,
    "paymentReference" TEXT,
    "paymentSubmittedAt" TIMESTAMP(3),
    "holdExpiresAt" TIMESTAMP(3),
    "paymentDueAt" TIMESTAMP(3),
    "hostConfirmDueAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "declineReason" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "paymentConfirmedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "paymentOutcome" "StayPaymentOutcome",
    "paymentOutcomeAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" "ReservationActor",
    "cancelWasPaid" BOOLEAN,
    "cancelReversalExpected" BOOLEAN,
    "reversalReference" TEXT,
    "cancelReasonCode" TEXT,
    "cancelReasonText" TEXT,
    "refundEntitledKes" INTEGER,
    "refundPendingSince" TIMESTAMP(3),
    "refundConfirmedAt" TIMESTAMP(3),
    "refundAutoConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "cancelFinalStatus" "ReservationStatus",
    "disputedFromStatus" "ReservationStatus",
    "version" INTEGER NOT NULL DEFAULT 0,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationEvent" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "fromStatus" "ReservationStatus",
    "toStatus" "ReservationStatus",
    "actorId" TEXT,
    "actorType" "ReservationActor" NOT NULL,
    "reason" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReservationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StayDispute" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "openedById" TEXT NOT NULL,
    "openedBy" "ReservationActor" NOT NULL,
    "statement" TEXT NOT NULL,
    "evidence" TEXT,
    "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN',
    "previousStatus" "ReservationStatus" NOT NULL,
    "outcome" "ReservationStatus",
    "decisionNote" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StayDispute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationOutbox" (
    "id" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channel" "OutboxChannel" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StayCalendarEntry_reservationId_key" ON "StayCalendarEntry"("reservationId");

-- CreateIndex
CREATE INDEX "StayCalendarEntry_listingId_active_idx" ON "StayCalendarEntry"("listingId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "Reservation_code_key" ON "Reservation"("code");

-- CreateIndex
CREATE INDEX "Reservation_hostId_status_idx" ON "Reservation"("hostId", "status");

-- CreateIndex
CREATE INDEX "Reservation_guestId_createdAt_idx" ON "Reservation"("guestId", "createdAt");

-- CreateIndex
CREATE INDEX "Reservation_listingId_status_idx" ON "Reservation"("listingId", "status");

-- CreateIndex
CREATE INDEX "Reservation_status_holdExpiresAt_idx" ON "Reservation"("status", "holdExpiresAt");

-- CreateIndex
CREATE INDEX "Reservation_status_paymentDueAt_idx" ON "Reservation"("status", "paymentDueAt");

-- CreateIndex
CREATE INDEX "Reservation_status_hostConfirmDueAt_idx" ON "Reservation"("status", "hostConfirmDueAt");

-- CreateIndex
CREATE UNIQUE INDEX "Reservation_guestId_idempotencyKey_key" ON "Reservation"("guestId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ReservationEvent_reservationId_createdAt_idx" ON "ReservationEvent"("reservationId", "createdAt");

-- CreateIndex
CREATE INDEX "ReservationEvent_type_createdAt_idx" ON "ReservationEvent"("type", "createdAt");

-- CreateIndex
CREATE INDEX "StayDispute_status_createdAt_idx" ON "StayDispute"("status", "createdAt");

-- CreateIndex
CREATE INDEX "StayDispute_reservationId_idx" ON "StayDispute"("reservationId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationOutbox_dedupeKey_key" ON "NotificationOutbox"("dedupeKey");

-- CreateIndex
CREATE INDEX "NotificationOutbox_status_createdAt_idx" ON "NotificationOutbox"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Conversation_reservationId_idx" ON "Conversation"("reservationId");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayCalendarEntry" ADD CONSTRAINT "StayCalendarEntry_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "StayListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayCalendarEntry" ADD CONSTRAINT "StayCalendarEntry_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "StayListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationEvent" ADD CONSTRAINT "ReservationEvent_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayDispute" ADD CONSTRAINT "StayDispute_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationOutbox" ADD CONSTRAINT "NotificationOutbox_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- SQL-only (Prisma cannot model these; see CLAUDE.md §10). SC-13: no double booking.
ALTER TABLE "StayCalendarEntry" ADD CONSTRAINT "StayCalendarEntry_no_overlap"
  EXCLUDE USING gist ("listingId" WITH =, daterange("startDate", "endDate", '[)') WITH &&) WHERE (active);
ALTER TABLE "StayCalendarEntry" ADD CONSTRAINT "StayCalendarEntry_valid_range" CHECK ("endDate" > "startDate");
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_valid_range" CHECK ("checkOut" > "checkIn" AND "nights" >= 1 AND "guests" >= 1 AND "totalKes" >= 0);
