-- W5b (SC-21): every business figure is a setting. Additive: a permission for the "Rules and limits" page,
-- and the snapshots a reservation keeps so a later settings change never moves a window already running.
ALTER TYPE "Permission" ADD VALUE IF NOT EXISTS 'MANAGE_PLATFORM_RULES';
ALTER TABLE "Reservation" ADD COLUMN "refundAutoConfirmAt" TIMESTAMP(3);
ALTER TABLE "Reservation" ADD COLUMN "paymentOutcomeDueAt" TIMESTAMP(3);
ALTER TABLE "Reservation" ADD COLUMN "policyTerms" JSONB;
