-- T-051 (R-M13, HIGH-STAKES, design approved 19 Nov 2026): an M-PESA receipt can belong to one
-- payment only. Partial unique index (NULL allowed many times). SQL only: Prisma cannot model a
-- partial index (§10); never apply a generated DROP of it.
-- Fail closed: if duplicates already exist the migration stops here and changes nothing.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Payment"
    WHERE "transactionCode" IS NOT NULL
    GROUP BY "transactionCode"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'T-051: duplicate Payment.transactionCode values exist; resolve them before applying this migration';
  END IF;
END $$;

CREATE UNIQUE INDEX "Payment_transactionCode_unique_not_null" ON "Payment"("transactionCode") WHERE "transactionCode" IS NOT NULL;
