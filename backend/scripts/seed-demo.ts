// npm run seed:demo — local demo inventory (6 rentals, 4 BnB stays, one host till) for the UAT lister.
// `npm run seed:demo -- --remove` archives it again. Prints counts only. Refuses NODE_ENV=production.
import "dotenv/config";
import { assertNotProduction } from "./uat/seedUat";

(async () => {
  assertNotProduction(process.env.NODE_ENV); // before any database access
  const { default: prisma } = await import("../src/utils/prisma");
  const { removeDemo, seedDemo } = await import("./demo/seedDemo");
  try {
    if (process.argv.includes("--remove")) {
      const r = await removeDemo({ prisma, nodeEnv: process.env.NODE_ENV });
      console.log(`[demo] archived ${r.rentals} rentals and ${r.stays} stays (${r.staysKept} kept: reservation in progress); removed ${r.paymentMethods} demo till`);
    } else {
      const r = await seedDemo({ prisma, nodeEnv: process.env.NODE_ENV });
      console.log(`[demo] rentals created ${r.rentals.created}, existing ${r.rentals.existing}; stays created ${r.stays.created}, existing ${r.stays.existing}; demo till ${r.paymentMethod}`);
    }
  } finally {
    await prisma.$disconnect();
  }
})().catch((err) => {
  const code = (err as { code?: string })?.code;
  console.error(`[demo] failed${code ? ` (${code})` : ""}: ${err instanceof Error ? err.message : "unknown error"}`);
  if (code && /ALLOWANCE/.test(code)) console.error("[demo] Not enough allowances: run `npm run seed:uat -- --top-up` (BnB) or give the UAT lister a rental package.");
  process.exit(1);
});
