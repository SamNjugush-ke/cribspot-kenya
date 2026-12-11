-- W6c: per-attempt M-PESA results for support (additive, nullable).
ALTER TABLE "StayPayment" ADD COLUMN "resultDesc" TEXT;
ALTER TABLE "StayPayment" ADD COLUMN "resultVia" TEXT;
ALTER TABLE "StayPayment" ADD COLUMN "stkResponseCode" TEXT;
ALTER TABLE "StayPayment" ADD COLUMN "stkResponseDesc" TEXT;
ALTER TABLE "StayPayment" ADD COLUMN "earlyResultCode" INTEGER;
ALTER TABLE "StayPayment" ADD COLUMN "earlyResultDesc" TEXT;
ALTER TABLE "StayPayment" ADD COLUMN "earlyResultAt" TIMESTAMP(3);
