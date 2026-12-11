-- CreateEnum
CREATE TYPE "LedgerNormal" AS ENUM ('DEBIT', 'CREDIT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Permission" ADD VALUE 'PROCESS_PAYOUTS';
ALTER TYPE "Permission" ADD VALUE 'PROCESS_REFUNDS';
ALTER TYPE "Permission" ADD VALUE 'MANAGE_PLATFORM_FEES';
ALTER TYPE "Permission" ADD VALUE 'VIEW_LEDGER';

-- CreateTable
CREATE TABLE "LedgerAccount" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normal" "LedgerNormal" NOT NULL,
    "hostId" TEXT,
    "reservationId" TEXT,
    "balanceKes" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerTransaction" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "memo" TEXT,
    "idempotencyKey" TEXT,
    "reservationId" TEXT,
    "stayPaymentId" TEXT,
    "paymentId" TEXT,
    "withdrawalId" TEXT,
    "refundPayoutId" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerEntry" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "debitKes" INTEGER NOT NULL DEFAULT 0,
    "creditKes" INTEGER NOT NULL DEFAULT 0,
    "reservationId" TEXT,
    "hostId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HostWallet" (
    "hostId" TEXT NOT NULL,
    "pendingKes" INTEGER NOT NULL DEFAULT 0,
    "availableKes" INTEGER NOT NULL DEFAULT 0,
    "inWithdrawalKes" INTEGER NOT NULL DEFAULT 0,
    "debtKes" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HostWallet_pkey" PRIMARY KEY ("hostId")
);

-- CreateIndex
CREATE UNIQUE INDEX "LedgerAccount_key_key" ON "LedgerAccount"("key");

-- CreateIndex
CREATE INDEX "LedgerAccount_code_idx" ON "LedgerAccount"("code");

-- CreateIndex
CREATE INDEX "LedgerAccount_hostId_idx" ON "LedgerAccount"("hostId");

-- CreateIndex
CREATE INDEX "LedgerAccount_reservationId_idx" ON "LedgerAccount"("reservationId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerTransaction_idempotencyKey_key" ON "LedgerTransaction"("idempotencyKey");

-- CreateIndex
CREATE INDEX "LedgerTransaction_reservationId_idx" ON "LedgerTransaction"("reservationId");

-- CreateIndex
CREATE INDEX "LedgerTransaction_kind_createdAt_idx" ON "LedgerTransaction"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "LedgerTransaction_createdAt_idx" ON "LedgerTransaction"("createdAt");

-- CreateIndex
CREATE INDEX "LedgerEntry_accountId_createdAt_idx" ON "LedgerEntry"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "LedgerEntry_transactionId_idx" ON "LedgerEntry"("transactionId");

-- CreateIndex
CREATE INDEX "LedgerEntry_reservationId_idx" ON "LedgerEntry"("reservationId");

-- CreateIndex
CREATE INDEX "LedgerEntry_hostId_createdAt_idx" ON "LedgerEntry"("hostId", "createdAt");

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "LedgerTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- =====================================================================================================
-- W6 ledger guards (SQL only; Prisma cannot express them). Never drop them (see CLAUDE.md §10).
-- =====================================================================================================

-- 1. Each entry is exactly one positive debit or one positive credit.
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_one_side_positive"
  CHECK ("debitKes" >= 0 AND "creditKes" >= 0 AND (("debitKes" > 0) <> ("creditKes" > 0)));

-- 2. Liability and host balances never go negative; host debt is recorded on 1300 (a debit balance >= 0).
ALTER TABLE "LedgerAccount" ADD CONSTRAINT "LedgerAccount_no_negative_balance"
  CHECK ("code" NOT IN ('1300', '2000', '2100', '2200', '2300', '2400', '2500') OR "balanceKes" >= 0);
ALTER TABLE "HostWallet" ADD CONSTRAINT "HostWallet_non_negative"
  CHECK ("pendingKes" >= 0 AND "availableKes" >= 0 AND "inWithdrawalKes" >= 0 AND "debtKes" >= 0);

-- 3. Append-only: entries and transactions are never updated or deleted (corrections are new reversing postings).
CREATE OR REPLACE FUNCTION ledger_refuse_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'LEDGER_APPEND_ONLY: % on % is not allowed', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER "LedgerEntry_append_only" BEFORE UPDATE OR DELETE ON "LedgerEntry" FOR EACH ROW EXECUTE FUNCTION ledger_refuse_change();
CREATE TRIGGER "LedgerTransaction_append_only" BEFORE UPDATE OR DELETE ON "LedgerTransaction" FOR EACH ROW EXECUTE FUNCTION ledger_refuse_change();

-- 4. Every transaction sums to 0 at commit (deferred constraint trigger).
CREATE OR REPLACE FUNCTION ledger_check_balanced() RETURNS trigger AS $$
DECLARE diff BIGINT;
BEGIN
  SELECT COALESCE(SUM("debitKes"), 0) - COALESCE(SUM("creditKes"), 0) INTO diff FROM "LedgerEntry" WHERE "transactionId" = NEW."transactionId";
  IF diff <> 0 THEN
    RAISE EXCEPTION 'LEDGER_UNBALANCED: transaction % is off by %', NEW."transactionId", diff USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER "LedgerEntry_balanced" AFTER INSERT ON "LedgerEntry"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_balanced();

-- 5. Balances: each entry updates its account's cached balance and, for host accounts, the HostWallet row,
--    in the same statement (so the CHECKs above refuse a posting that would make them negative).
CREATE OR REPLACE FUNCTION ledger_apply_entry() RETURNS trigger AS $$
DECLARE a RECORD; delta INT;
BEGIN
  SELECT "code", "normal", "hostId" INTO a FROM "LedgerAccount" WHERE "id" = NEW."accountId";
  delta := CASE WHEN a."normal" = 'CREDIT' THEN NEW."creditKes" - NEW."debitKes" ELSE NEW."debitKes" - NEW."creditKes" END;
  UPDATE "LedgerAccount" SET "balanceKes" = "balanceKes" + delta, "updatedAt" = now() WHERE "id" = NEW."accountId";
  IF a."hostId" IS NOT NULL AND a."code" IN ('2000', '2100', '2200', '1300') THEN
    -- Create the wallet row with zeros first (a negative candidate row would fail the CHECK before ON CONFLICT).
    INSERT INTO "HostWallet" ("hostId", "updatedAt") VALUES (a."hostId", now()) ON CONFLICT ("hostId") DO NOTHING;
    UPDATE "HostWallet" SET
      "pendingKes" = "pendingKes" + CASE WHEN a."code" = '2000' THEN delta ELSE 0 END,
      "availableKes" = "availableKes" + CASE WHEN a."code" = '2100' THEN delta ELSE 0 END,
      "inWithdrawalKes" = "inWithdrawalKes" + CASE WHEN a."code" = '2200' THEN delta ELSE 0 END,
      "debtKes" = "debtKes" + CASE WHEN a."code" = '1300' THEN delta ELSE 0 END,
      "updatedAt" = now()
    WHERE "hostId" = a."hostId";
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER "LedgerEntry_apply" AFTER INSERT ON "LedgerEntry" FOR EACH ROW EXECUTE FUNCTION ledger_apply_entry();

-- 6. The chart of accounts (spec §4). Per-host and per-reservation sub-accounts are created on demand.
INSERT INTO "LedgerAccount" ("id", "key", "code", "name", "normal") VALUES
  ('ledger_1000', '1000', '1000', 'M-PESA collection account — cash (1100 + 1200)', 'DEBIT'),
  ('ledger_1100', '1100', '1100', 'Guest funds held', 'DEBIT'),
  ('ledger_1200', '1200', '1200', 'CribSpot operating cash', 'DEBIT'),
  ('ledger_1300', '1300', '1300', 'Host receivable — negative balances', 'DEBIT'),
  ('ledger_2000', '2000', '2000', 'Host earnings pending', 'CREDIT'),
  ('ledger_2100', '2100', '2100', 'Host earnings available', 'CREDIT'),
  ('ledger_2200', '2200', '2200', 'Host withdrawals in progress', 'CREDIT'),
  ('ledger_2300', '2300', '2300', 'Guest refunds payable', 'CREDIT'),
  ('ledger_2400', '2400', '2400', 'Suspense — unmatched, late or duplicate guest payments', 'CREDIT'),
  ('ledger_2500', '2500', '2500', 'Fee pending', 'CREDIT'),
  ('ledger_4000', '4000', '4000', 'Revenue — listing packages', 'CREDIT'),
  ('ledger_4100', '4100', '4100', 'Revenue — processing fees', 'CREDIT'),
  ('ledger_5000', '5000', '5000', 'Expense — M-PESA charges (refunds, payouts)', 'DEBIT');
