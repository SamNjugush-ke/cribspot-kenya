// T-047 (R-M6, R-M11): unexpected failures never reach the client or the logs with internals or PII.
import fs from "fs";
import path from "path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { logger } from "../src/lib/logger";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const SECRET = "connect ECONNREFUSED 10.0.0.5:5432 for jane.doe@example.com";

afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("500 responses", () => {
  it("answer a fixed message; the log has the error's name and code only", async () => {
    await truncateAll();
    const u = await prisma.user.create({ data: { name: "R", email: "r@leak.cribspot.test", password: "x", role: "RENTER" } });
    const boom = Object.assign(new Error(SECRET), { code: "P1001" });
    vi.spyOn(prisma.favorite, "findMany").mockRejectedValueOnce(boom);
    const logged = vi.spyOn(logger, "error");
    const r = await request(app).get("/api/favorites/me").set("Authorization", `Bearer ${generateToken({ id: u.id, role: "RENTER" })}`);
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ message: "Failed to fetch favorites" });
    expect(JSON.stringify(logged.mock.calls)).not.toContain("jane.doe");
    expect(JSON.stringify(logged.mock.calls)).toContain("P1001");
  });
});

describe("source guard", () => {
  const ROOT = path.join(__dirname, "..", "src");
  const ORPHANS = new Set<string>(); // the orphaned routes/admin.ts and routes/test.ts were deleted in T-055
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (p.endsWith(".ts") && !ORPHANS.has(p)) files.push(p);
    }
  };
  walk(ROOT);

  it("no response body carries an error object, its message or String(err)", () => {
    // Line by line; a body built from a domain error's user-facing text is marked on the line
    // before with "safe: domain error message".
    // W5 CF-5: also String(err?.message || err) and similar forms (found in support.controller.ts).
    const leak = /\b(error|details|message)\s*:\s*(String\((err|e|error)(\?\.message|\.message)?(\s*\|\|\s*(err|e|error))?\)|(err|e|error)(\?\.message|\.message)?)\s*[,}|]/;
    const offenders: string[] = [];
    for (const f of files) {
      const lines = fs.readFileSync(f, "utf8").split(/\r?\n/);
      lines.forEach((line, i) => {
        if (leak.test(line) && !(lines[i - 1] ?? "").includes("safe: domain error message")) offenders.push(`${path.relative(ROOT, f)}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("no console.* outside the config bootstrap (it prints variable names only)", () => {
    const offenders = files
      .filter((f) => !f.endsWith(path.join("config", "env.ts")) && /\bconsole\.(log|info|warn|error|debug)\(/.test(fs.readFileSync(f, "utf8")))
      .map((f) => path.relative(ROOT, f));
    expect(offenders).toEqual([]);
  });
});
