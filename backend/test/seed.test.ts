// T-038 (R-H7, R-L1): seed hygiene — no default password, never printed, production refused.
import { afterAll, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { DEFAULT_SEED_EMAIL_DOMAIN, seedConfig, SeedConfigError } from "../prisma/seedConfig";
import { prisma } from "./support/db";

const root = path.join(__dirname, "..");

afterAll(async () => {
  await prisma.$disconnect();
});

describe("seedConfig", () => {
  it("fails closed: missing, empty or short SEED_PASSWORD, and production, are refused", () => {
    expect(() => seedConfig({})).toThrow(SeedConfigError);
    expect(() => seedConfig({ SEED_PASSWORD: "" })).toThrow(/required/);
    expect(() => seedConfig({ SEED_PASSWORD: "short-pw" })).toThrow(/at least 10/);
    expect(() => seedConfig({ SEED_PASSWORD: "long-enough-pw", NODE_ENV: "production" })).toThrow(/production/);
    expect(() => seedConfig({ SEED_PASSWORD: "long-enough-pw", SEED_EMAIL_DOMAIN: "not a domain" })).toThrow(/domain/);
  });

  it("valid: the email domain defaults to the existing seed domain and can be overridden", () => {
    expect(seedConfig({ SEED_PASSWORD: "long-enough-pw" })).toEqual({ password: "long-enough-pw", emailDomain: DEFAULT_SEED_EMAIL_DOMAIN });
    expect(seedConfig({ SEED_PASSWORD: "long-enough-pw", SEED_EMAIL_DOMAIN: "Seed.CribSpot.test" }).emailDomain).toBe("seed.cribspot.test");
  });
});

describe("prisma/seed.ts", () => {
  const source = fs.readFileSync(path.join(root, "prisma", "seed.ts"), "utf8");

  it("has no fallback password and never logs it", () => {
    expect(source).not.toMatch(/process\.env\.SEED_PASSWORD\s*(\|\||\?\?)/);
    for (const line of source.split("\n").filter((l) => /console\.(log|info|warn|error)/.test(l))) {
      expect(line, line.trim()).not.toMatch(/SEED_PASSWORD\s*[,)]|password\s*[:=]\s*\$\{/);
    }
  });

  it("CLI without SEED_PASSWORD exits 1 before touching the database", async () => {
    const before = await prisma.user.count();
    const r = spawnSync(process.execPath, ["-r", "ts-node/register/transpile-only", "prisma/seed.ts"], {
      cwd: root,
      env: { ...process.env, SEED_PASSWORD: "", TS_NODE_TRANSPILE_ONLY: "true" },
      encoding: "utf8",
      timeout: 120_000,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("SEED_PASSWORD is required");
    expect(await prisma.user.count()).toBe(before);
  });
});

describe("RBAC seeders", () => {
  it("exactly one RBAC seeder exists, with no hard-coded account emails", () => {
    expect(fs.existsSync(path.join(root, "src", "scripts", "seedRbac.ts"))).toBe(false);
    expect(fs.existsSync(path.join(root, "scripts", "seedRbac.ts"))).toBe(false);
    const rbac = fs.readFileSync(path.join(root, "scripts", "seed-rbac.ts"), "utf8");
    expect(rbac).not.toMatch(/@rentalskenya\.co\.ke|@cribspot\.co\.ke/);
    expect(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts["seed:rbac"]).toContain("scripts/seed-rbac.ts");
  });
});
