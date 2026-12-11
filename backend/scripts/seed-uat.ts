// npm run seed:uat — creates the UAT accounts in the database of backend/.env.
// Prints counts and emails only; passwords go to backend/.uat/accounts.local.json (gitignored).
// `npm run seed:uat -- --top-up` also resets the UAT lister's seeded package allowances (local only).
import "dotenv/config";
import path from "path";
import { assertNotProduction } from "./uat/seedUat";

(async () => {
  assertNotProduction(process.env.NODE_ENV); // before any database access
  const { default: prisma } = await import("../src/utils/prisma");
  const { seedUatAccounts, seedUatBnbPackage, topUpUatBnbPackage } = await import("./uat/seedUat");
  const credentialsFile = path.resolve(__dirname, "..", ".uat", "accounts.local.json");
  try {
    const r = await seedUatAccounts({ prisma, credentialsFile, nodeEnv: process.env.NODE_ENV });
    console.log(`[uat] created ${r.created.length}, unchanged ${r.unchanged.length}, password reset ${r.reset.length}; phones set ${r.phones.set}, kept ${r.phones.kept}, taken ${r.phones.taken}`);
    console.log("[uat] credentials written to backend/.uat/accounts.local.json (gitignored; never commit or share)");
    const b = await seedUatBnbPackage({ prisma, nodeEnv: process.env.NODE_ENV });
    console.log(`[uat] BnB package: plan ${b.plan}, subscription ${b.subscription}; renter phone ${b.renterPhone}`);
    if (process.argv.includes("--top-up")) {
      const t = await topUpUatBnbPackage({ prisma, nodeEnv: process.env.NODE_ENV });
      const r2 = t.remaining;
      console.log(`[uat] top-up: ${t.subscription}; remaining rental ${r2.listings}/${r2.featured} featured, BnB ${r2.stayListings}/${r2.stayFeatured} featured`);
    }
  } finally {
    await prisma.$disconnect();
  }
})().catch((err) => {
  console.error(err instanceof Error ? err.message : "[uat] failed");
  process.exit(1);
});
