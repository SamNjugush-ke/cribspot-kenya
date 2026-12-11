-- CreateEnum
CREATE TYPE "PlanScope" AS ENUM ('RENTAL', 'BNB', 'MIXED');

-- CreateEnum
CREATE TYPE "AllowanceKind" AS ENUM ('RENTAL_LISTING', 'RENTAL_FEATURED', 'STAY_LISTING', 'STAY_FEATURED');

-- CreateEnum
CREATE TYPE "AllowanceReleaseReason" AS ENUM ('UNPUBLISHED', 'UNFEATURED', 'EXPIRED', 'MOVED', 'ARCHIVED', 'ADMIN');

-- AlterTable
ALTER TABLE "Property" ADD COLUMN     "publishedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "remainingStayFeatured" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "remainingStayListings" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SubscriptionPlan" ADD COLUMN     "scope" "PlanScope" NOT NULL DEFAULT 'RENTAL',
ADD COLUMN     "stayFeatured" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "stayListings" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "AllowanceAllocation" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "AllowanceKind" NOT NULL,
    "propertyId" TEXT,
    "allocatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "releaseReason" "AllowanceReleaseReason",

    CONSTRAINT "AllowanceAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AllowanceAllocation_subscriptionId_releasedAt_idx" ON "AllowanceAllocation"("subscriptionId", "releasedAt");

-- CreateIndex
CREATE INDEX "AllowanceAllocation_userId_kind_releasedAt_idx" ON "AllowanceAllocation"("userId", "kind", "releasedAt");

-- CreateIndex
CREATE INDEX "AllowanceAllocation_propertyId_kind_idx" ON "AllowanceAllocation"("propertyId", "kind");

-- AddForeignKey
ALTER TABLE "AllowanceAllocation" ADD CONSTRAINT "AllowanceAllocation_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AllowanceAllocation" ADD CONSTRAINT "AllowanceAllocation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AllowanceAllocation" ADD CONSTRAINT "AllowanceAllocation_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;
