-- A-60 (W6 close): per-attempt M-PESA results on package payments (additive, nullable).
ALTER TABLE "Payment" ADD COLUMN "resultCode" INTEGER;
ALTER TABLE "Payment" ADD COLUMN "resultDesc" TEXT;
ALTER TABLE "Payment" ADD COLUMN "resultVia" TEXT;
ALTER TABLE "Payment" ADD COLUMN "earlyResultCode" INTEGER;
ALTER TABLE "Payment" ADD COLUMN "earlyResultDesc" TEXT;
ALTER TABLE "Payment" ADD COLUMN "earlyResultAt" TIMESTAMP(3);
ALTER TABLE "Payment" ADD COLUMN "stkResponseCode" TEXT;
ALTER TABLE "Payment" ADD COLUMN "stkResponseDesc" TEXT;
