-- D-36 (T-049): deletion semantics. No data is changed.
-- 1) Listings are archived instead of hard-deleted.
ALTER TYPE "ListingStatus" ADD VALUE 'ARCHIVED';
ALTER TABLE "Property" ADD COLUMN "archivedAt" TIMESTAMP(3);

-- 2) Payment history is never deleted with a user.
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_userId_fkey";
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3) Conversation.propertyId gets a foreign key. NOT VALID: enforced for new and changed rows
--    without checking (or touching) existing ones; production may hold orphans from past hard
--    deletes. Validate with `ALTER TABLE "Conversation" VALIDATE CONSTRAINT "Conversation_propertyId_fkey"`
--    after the read-only orphan check (P-04). The local dev database had 0 orphans (19 Nov 2026).
CREATE INDEX "Conversation_propertyId_idx" ON "Conversation"("propertyId");
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
