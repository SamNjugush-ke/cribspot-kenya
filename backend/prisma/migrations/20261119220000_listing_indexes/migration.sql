-- T-048 (R-M9): indexes for the listing, search, favourite and package queries. Additive.
-- Plain CREATE INDEX: Prisma applies a migration as one script, where CREATE INDEX CONCURRENTLY
-- is not allowed; these tables are small (about 471 listings in production on 18 Oct 2026),
-- so the brief lock is acceptable.
CREATE INDEX "Property_status_createdAt_idx" ON "Property"("status", "createdAt");
CREATE INDEX "Property_status_publishedAt_idx" ON "Property"("status", "publishedAt");
CREATE INDEX "Property_listerId_status_idx" ON "Property"("listerId", "status");
CREATE INDEX "Property_county_status_idx" ON "Property"("county", "status");
CREATE INDEX "Property_featured_status_idx" ON "Property"("featured", "status");
CREATE INDEX "Unit_propertyId_idx" ON "Unit"("propertyId");
CREATE INDEX "Unit_rent_idx" ON "Unit"("rent");
CREATE INDEX "Unit_bedrooms_idx" ON "Unit"("bedrooms");
CREATE INDEX "Image_propertyId_idx" ON "Image"("propertyId");
CREATE INDEX "Favorite_propertyId_idx" ON "Favorite"("propertyId");
CREATE INDEX "Subscription_userId_isActive_expiresAt_idx" ON "Subscription"("userId", "isActive", "expiresAt");
