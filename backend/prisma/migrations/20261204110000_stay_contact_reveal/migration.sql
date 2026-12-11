-- W5 CF-3 (A-54): contact reveals on BnB stays. Additive: propertyId becomes optional, stayListingId is added;
-- every existing row keeps its propertyId, so the CHECK holds for them. No data rewrite.
ALTER TABLE "ContactReveal" ALTER COLUMN "propertyId" DROP NOT NULL;
ALTER TABLE "ContactReveal" ADD COLUMN "stayListingId" TEXT;
CREATE INDEX "ContactReveal_stayListingId_createdAt_idx" ON "ContactReveal"("stayListingId", "createdAt");
ALTER TABLE "ContactReveal" ADD CONSTRAINT "ContactReveal_stayListingId_fkey" FOREIGN KEY ("stayListingId") REFERENCES "StayListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContactReveal" ADD CONSTRAINT "ContactReveal_one_target" CHECK (num_nonnulls("propertyId", "stayListingId") = 1);
