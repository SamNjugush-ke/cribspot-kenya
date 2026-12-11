// Starts the API against the TEST database for Playwright (frontend `npm run e2e`).
// Order: load .env.test → fail-closed guard → migrate deploy → seed fixtures → start the server.
import { spawnSync } from "child_process";
import path from "path";
import { loadTestEnv } from "../support/loadTestEnv";
import { assertTestDatabase } from "../support/guard";

const testEnv = loadTestEnv();
assertTestDatabase(testEnv.DATABASE_URL);
Object.assign(process.env, testEnv); // .env.test defines every key, so backend/.env never fills gaps

const backendDir = path.resolve(__dirname, "..", "..");
const r = spawnSync("npx", ["prisma", "migrate", "deploy"], {
  cwd: backendDir,
  env: process.env,
  encoding: "utf8",
  shell: process.platform === "win32",
});
if (r.status !== 0) {
  console.error("[e2e] prisma migrate deploy failed");
  process.exit(1);
}

(async () => {
  // W6: pay now talks to a fake Daraja on 127.0.0.1 (no network, no money), and the callback comes back to this API.
  const { startFakeDaraja } = await import("./fakeDaraja");
  process.env.MPESA_BASE_URL = await startFakeDaraja();
  process.env.MPESA_CALLBACK_URL = `http://127.0.0.1:${process.env.PORT}/api/payments/mpesa/callback/${process.env.MPESA_CALLBACK_TOKEN}`;
  const { seedE2EFixtures } = await import("./fixtures");
  await seedE2EFixtures();
  console.log("[e2e] fixtures seeded; starting API on the test database");
  await import("../../src/index");
  // W6: release due earnings every few seconds (the production job runs every 10 minutes).
  const { releaseDueEarnings } = await import("../../src/modules/finance/payNowMoney.service");
  setInterval(() => void releaseDueEarnings().catch(() => undefined), 3_000);
})().catch((err) => {
  console.error("[e2e] failed:", err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
