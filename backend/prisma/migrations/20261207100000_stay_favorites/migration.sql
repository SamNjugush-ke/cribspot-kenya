-- W7f (A-66): saved stays (StayFavorite). Additive only: one new table, its indexes and foreign keys.
-- CreateTable
CREATE TABLE "StayFavorite" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stayId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StayFavorite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StayFavorite_stayId_idx" ON "StayFavorite"("stayId");

-- CreateIndex
CREATE UNIQUE INDEX "StayFavorite_userId_stayId_key" ON "StayFavorite"("userId", "stayId");

-- AddForeignKey
ALTER TABLE "StayFavorite" ADD CONSTRAINT "StayFavorite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayFavorite" ADD CONSTRAINT "StayFavorite_stayId_fkey" FOREIGN KEY ("stayId") REFERENCES "StayListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

