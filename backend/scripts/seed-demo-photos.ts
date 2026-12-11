// npm run seed:demo-photos — W7j (A-68): demo data with real photos on the LOCAL dev database only.
// Refuses NODE_ENV=production and any database that is not local `rentalskenya` (or a local _test database),
// before importing the database client. Takes a pg_dump of the dev database before any write (H-041 method).
// Prints a summary; never prints passwords, database URLs or other secrets.
import "dotenv/config";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { assertDemoTarget, DemoTargetError } from "./demo/demoPhotosRules";

function backup(database: string): string | null {
  if (database.endsWith("_test")) return null;
  const dir = path.join(__dirname, "..", "..", ".local-backups");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `${database}-pre-W7j-demo-${stamp}.dump`);
  const r = spawnSync("pg_dump", ["-Fc", "-f", file, `--dbname=${process.env.DATABASE_URL}`], { stdio: ["ignore", "ignore", "pipe"] });
  if (r.status !== 0 || !fs.existsSync(file) || fs.statSync(file).size === 0) throw new Error("pg_dump failed; nothing was written");
  return path.basename(file);
}

(async () => {
  let target: { database: string; host: string };
  try {
    target = assertDemoTarget(process.env);
  } catch (e) {
    console.error(`[demo-photos] ${e instanceof DemoTargetError ? e.message : "refusing to run"}`);
    process.exit(1);
  }
  const file = backup(target.database);
  if (file) console.log(`[demo-photos] backup: .local-backups/${file}`);
  const { default: prisma } = await import("../src/utils/prisma");
  const { seedDemoPhotos } = await import("./demo/seedDemoPhotos");
  try {
    const r = await seedDemoPhotos(prisma, (s) => console.log(s));
    const rows = r.changes.map((c) => ({ kind: c.kind, listing: c.title.slice(0, 44), action: c.action, set: c.set, added: c.added, removed: c.removed, county: c.county ?? "", price: c.price ?? "" }));
    if (rows.length) console.table(rows);
    const fixed = r.changes.filter((c) => c.action !== "added").length;
    const added = r.changes.filter((c) => c.action === "added").length;
    console.log(`[demo-photos] listings fixed ${fixed}, listings added ${added}, photos added ${r.changes.reduce((n, c) => n + c.added, 0)}, illustrations removed ${r.changes.reduce((n, c) => n + c.removed, 0)}`);
    console.log(`[demo-photos] demo listers created ${r.users.length}, packages ${r.packages}, payment details ${r.methods}, phones filled ${r.phones.length}${r.phones.length ? ` (${r.phones.join(", ")})` : ""}`);
    console.log(`[demo-photos] UAT renter: saved rentals +${r.favourites}, saved stays +${r.stayFavourites}, alerts on +${r.alerts}; blog posts fixed or added 0 (see the report)`);
    const total = r.changes.length + r.users.length + r.packages + r.methods + r.phones.length + r.favourites + r.stayFavourites + r.alerts;
    console.log(`[demo-photos] total changes: ${total}`);
  } finally {
    await prisma.$disconnect();
  }
})().catch((err) => {
  console.error(`[demo-photos] failed: ${err instanceof Error ? err.message : "unknown error"}`);
  process.exit(1);
});
