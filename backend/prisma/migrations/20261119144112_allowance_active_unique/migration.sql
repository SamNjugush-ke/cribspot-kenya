-- T-035 (§16.6): at most one ACTIVE allocation per (listing, kind). Prisma cannot express a
-- partial unique index, so it lives here (documented in CLAUDE.md §10).
CREATE UNIQUE INDEX "AllowanceAllocation_active_property_kind_key"
  ON "AllowanceAllocation" ("propertyId", "kind")
  WHERE "releasedAt" IS NULL AND "propertyId" IS NOT NULL;
