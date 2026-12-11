-- W3-2 (A-49, §17): BnB Stays migration A — listings, photos, charges, amenity scope, host payment
-- methods, host suspension, conversation link to stays, BnB permissions. Additive only.

-- CreateEnum
CREATE TYPE "AmenityScope" AS ENUM ('RENTAL', 'STAY', 'BOTH');

-- CreateEnum
CREATE TYPE "StayType" AS ENUM ('ENTIRE_PLACE', 'PRIVATE_ROOM', 'BUNK_BED', 'SHARED_SPACE');

-- CreateEnum
CREATE TYPE "StayStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'UNPUBLISHED', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "StayBookingMode" AS ENUM ('REQUEST', 'INSTANT');

-- CreateEnum
CREATE TYPE "CancellationPolicy" AS ENUM ('FLEXIBLE', 'MODERATE', 'FIRM');

-- CreateEnum
CREATE TYPE "StayChargeKind" AS ENUM ('FEE', 'DISCOUNT');

-- CreateEnum
CREATE TYPE "HostPaymentMethodType" AS ENUM ('MPESA_PAYBILL', 'MPESA_TILL', 'MPESA_SEND_MONEY', 'BANK_TRANSFER');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Permission" ADD VALUE 'MANAGE_OWN_STAYS';
ALTER TYPE "Permission" ADD VALUE 'MANAGE_OWN_STAY_RESERVATIONS';
ALTER TYPE "Permission" ADD VALUE 'MODERATE_STAYS';
ALTER TYPE "Permission" ADD VALUE 'VIEW_ALL_RESERVATIONS';
ALTER TYPE "Permission" ADD VALUE 'RESOLVE_RESERVATION_DISPUTES';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "hostReviewFlaggedAt" TIMESTAMP(3),
ADD COLUMN     "hostSuspendedAt" TIMESTAMP(3),
ADD COLUMN     "hostSuspendedUntil" TIMESTAMP(3),
ADD COLUMN     "hostSuspensionReason" TEXT;

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "stayListingId" TEXT;

-- AlterTable
ALTER TABLE "Amenity" ADD COLUMN     "scope" "AmenityScope" NOT NULL DEFAULT 'BOTH';

-- AlterTable
ALTER TABLE "AllowanceAllocation" ADD COLUMN     "stayListingId" TEXT;

-- CreateTable
CREATE TABLE "StayListing" (
    "id" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "stayType" "StayType" NOT NULL DEFAULT 'ENTIRE_PLACE',
    "propertyType" TEXT,
    "bedrooms" INTEGER NOT NULL DEFAULT 1,
    "beds" INTEGER NOT NULL DEFAULT 1,
    "bathrooms" INTEGER NOT NULL DEFAULT 1,
    "maxGuests" INTEGER NOT NULL DEFAULT 2,
    "minNights" INTEGER NOT NULL DEFAULT 1,
    "maxNights" INTEGER,
    "nightlyPriceKes" INTEGER NOT NULL DEFAULT 0,
    "cancellationPolicy" "CancellationPolicy" NOT NULL DEFAULT 'MODERATE',
    "bookingMode" "StayBookingMode" NOT NULL DEFAULT 'REQUEST',
    "checkInTime" TEXT NOT NULL DEFAULT '10:00',
    "checkOutTime" TEXT NOT NULL DEFAULT '10:00',
    "county" TEXT,
    "area" TEXT,
    "approxLat" DOUBLE PRECISION,
    "approxLng" DOUBLE PRECISION,
    "exactLat" DOUBLE PRECISION,
    "exactLng" DOUBLE PRECISION,
    "mapLink" TEXT,
    "estate" TEXT,
    "building" TEXT,
    "floor" TEXT,
    "houseNumber" TEXT,
    "checkInDetails" TEXT,
    "status" "StayStatus" NOT NULL DEFAULT 'DRAFT',
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3),
    "suspendedAt" TIMESTAMP(3),
    "suspendedReason" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StayListing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StayPhoto" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "alt" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StayPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StayCharge" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "kind" "StayChargeKind" NOT NULL,
    "amountKes" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "StayCharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StayAmenity" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "amenityId" TEXT NOT NULL,

    CONSTRAINT "StayAmenity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HostPaymentMethod" (
    "id" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "type" "HostPaymentMethodType" NOT NULL,
    "label" TEXT,
    "businessNumber" TEXT,
    "accountReference" TEXT,
    "tillNumber" TEXT,
    "phoneNumber" TEXT,
    "accountName" TEXT,
    "bankName" TEXT,
    "bankBranch" TEXT,
    "bankAccountNumberEnc" TEXT,
    "bankAccountLast4" TEXT,
    "instructions" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostPaymentMethod_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StayListing_slug_key" ON "StayListing"("slug");

-- CreateIndex
CREATE INDEX "StayListing_hostId_status_idx" ON "StayListing"("hostId", "status");

-- CreateIndex
CREATE INDEX "StayListing_status_county_idx" ON "StayListing"("status", "county");

-- CreateIndex
CREATE INDEX "StayListing_status_nightlyPriceKes_idx" ON "StayListing"("status", "nightlyPriceKes");

-- CreateIndex
CREATE INDEX "StayPhoto_listingId_position_idx" ON "StayPhoto"("listingId", "position");

-- CreateIndex
CREATE INDEX "StayCharge_listingId_idx" ON "StayCharge"("listingId");

-- CreateIndex
CREATE UNIQUE INDEX "StayAmenity_listingId_amenityId_key" ON "StayAmenity"("listingId", "amenityId");

-- CreateIndex
CREATE INDEX "HostPaymentMethod_hostId_isActive_idx" ON "HostPaymentMethod"("hostId", "isActive");

-- CreateIndex
CREATE INDEX "Conversation_stayListingId_idx" ON "Conversation"("stayListingId");

-- CreateIndex
CREATE INDEX "AllowanceAllocation_stayListingId_kind_idx" ON "AllowanceAllocation"("stayListingId", "kind");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_stayListingId_fkey" FOREIGN KEY ("stayListingId") REFERENCES "StayListing"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AllowanceAllocation" ADD CONSTRAINT "AllowanceAllocation_stayListingId_fkey" FOREIGN KEY ("stayListingId") REFERENCES "StayListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayListing" ADD CONSTRAINT "StayListing_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayPhoto" ADD CONSTRAINT "StayPhoto_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "StayListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayCharge" ADD CONSTRAINT "StayCharge_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "StayListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayAmenity" ADD CONSTRAINT "StayAmenity_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "StayListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayAmenity" ADD CONSTRAINT "StayAmenity_amenityId_fkey" FOREIGN KEY ("amenityId") REFERENCES "Amenity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HostPaymentMethod" ADD CONSTRAINT "HostPaymentMethod_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- SQL-only (Prisma cannot model these; see CLAUDE.md §10):
-- at most one ACTIVE BnB allocation per stay listing and kind (as for rentals, T-035)
CREATE UNIQUE INDEX "AllowanceAllocation_active_stay_kind_key" ON "AllowanceAllocation" ("stayListingId", "kind") WHERE "releasedAt" IS NULL AND "stayListingId" IS NOT NULL;
-- an allocation covers a property or a stay listing, never both
ALTER TABLE "AllowanceAllocation" ADD CONSTRAINT "AllowanceAllocation_one_target" CHECK (num_nonnulls("propertyId", "stayListingId") <= 1);
