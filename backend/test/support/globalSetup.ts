// Runs once in the main Vitest process, before any worker starts.
import { spawnSync } from "child_process";
import path from "path";
import { assertTestDatabase } from "./guard";
import { loadTestEnv } from "./loadTestEnv";

export default function globalSetup() {
  const env = loadTestEnv();
  assertTestDatabase(env.DATABASE_URL); // throws before any query

  const backendDir = path.resolve(__dirname, "..", "..");
  const r = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    cwd: backendDir,
    env: { ...process.env, ...env },
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  if (r.status !== 0) {
    // Never echo the connection string.
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.replace(/postgres(ql)?:\/\/\S+/g, "<url>");
    throw new Error(`[test-setup] prisma migrate deploy failed:\n${out}`);
  }
}
