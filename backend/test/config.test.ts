import { describe, expect, it } from "vitest";
import { ConfigError, parseEnv } from "../src/config/env";

const base = {
  DATABASE_URL: "postgresql://u:p@localhost:5432/x_test",
  JWT_SECRET: "a".repeat(32),
};

function problemsOf(raw: Record<string, string | undefined>): string[] {
  try {
    parseEnv(raw);
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    return (e as ConfigError).problems;
  }
  return [];
}

describe("config (fail-closed)", () => {
  it("rejects a missing JWT_SECRET", () => {
    expect(problemsOf({ DATABASE_URL: base.DATABASE_URL })).toContain("JWT_SECRET is required");
  });

  it("rejects an empty JWT_SECRET", () => {
    expect(problemsOf({ ...base, JWT_SECRET: "" })).toContain("JWT_SECRET is required");
  });

  it("rejects a short JWT_SECRET without echoing its value", () => {
    const short = "short-secret-value-123";
    const problems = problemsOf({ ...base, JWT_SECRET: short });
    expect(problems).toContain("JWT_SECRET must be at least 32 characters");
    expect(problems.join(" ")).not.toContain(short);
  });

  it("accepts a valid configuration and applies defaults", () => {
    const { env } = parseEnv(base);
    expect(env.NODE_ENV).toBe("development");
    expect(env.PORT).toBe(4000);
    expect(env.JWT_SECRET).toHaveLength(32);
  });

  it("treats empty optional variables as unset", () => {
    const { env } = parseEnv({ ...base, PUBLIC_BASE_URL: "", PORT: "" });
    expect(env.PUBLIC_BASE_URL).toBeUndefined();
    expect(env.PORT).toBe(4000);
  });

  it("warns (names only) when optional services are missing outside production", () => {
    const { warnings } = parseEnv(base);
    expect(warnings.some((w) => w.includes("MPESA_CONSUMER_KEY"))).toBe(true);
    expect(warnings.some((w) => w.includes("SMTP_HOST"))).toBe(true);
  });

  it("requires public URL, M-PESA and SMTP settings in production", () => {
    const problems = problemsOf({ ...base, NODE_ENV: "production" });
    for (const k of ["PUBLIC_BASE_URL", "MPESA_CONSUMER_KEY", "MPESA_CALLBACK_URL", "SMTP_HOST", "SMTP_PASS"]) {
      expect(problems).toContain(`${k} is required in production`);
    }
  });

  it("rejects an unknown NODE_ENV", () => {
    expect(problemsOf({ ...base, NODE_ENV: "staging" }).some((p) => p.startsWith("NODE_ENV"))).toBe(true);
  });
});
