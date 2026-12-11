// backend/scripts/backfill-allocations.ts — `npm run backfill:allocations` (T-035, §16.6).
// Idempotent: run it any number of times; it prints counts only (no personal data).
import "dotenv/config";
import { backfillAllocations } from "../src/modules/allowances/allowance.service";
import prisma from "../src/utils/prisma";

backfillAllocations()
  .then((counts) => console.log("[backfill:allocations]", JSON.stringify(counts)))
  .catch((e) => {
    console.error("[backfill:allocations] failed:", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
