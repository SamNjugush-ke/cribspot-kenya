// T-053 (R-M5): the password is checked before an account's state is disclosed; repeated failures
// lock the account key for 15 minutes, for known and unknown emails alike.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { throttleKey } from "../src/modules/auth/loginThrottle";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const PASSWORD = "right-password-1";
let ipSeq = 0;
// a new client IP per request, so the per-IP limiter (T-036) never interferes
const login = (email: string, password: string) =>
  request(app).post("/api/auth/login").set("X-Forwarded-For", `10.9.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`).send({ email, password });

beforeEach(async () => {
  await truncateAll();
  const hash = await bcrypt.hash(PASSWORD, 4);
  await prisma.user.createMany({
    data: [
      { name: "OK", email: "ok@lock.cribspot.test", password: hash, role: "LISTER" },
      { name: "Banned", email: "banned@lock.cribspot.test", password: hash, role: "LISTER", isBanned: true },
      { name: "Unverified", email: "unverified@lock.cribspot.test", password: hash, role: "RENTER", emailVerified: false },
    ],
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("state is disclosed only after the password", () => {
  it("banned and unverified accounts with a wrong password look like any wrong password", async () => {
    for (const email of ["banned@lock.cribspot.test", "unverified@lock.cribspot.test", "nobody@lock.cribspot.test"]) {
      const r = await login(email, "wrong-password");
      expect(r.status).toBe(401);
      expect(r.body).toEqual({ message: "Invalid credentials" });
    }
    expect((await login("banned@lock.cribspot.test", PASSWORD)).body.code).toBe("ACCOUNT_BANNED");
    expect((await login("unverified@lock.cribspot.test", PASSWORD)).body.code).toBe("EMAIL_NOT_VERIFIED");
  });
});

describe("lockout", () => {
  it("10 failures lock the account for 15 minutes, even with the right password; unknown emails alike", async () => {
    for (let i = 0; i < 10; i++) expect((await login("ok@lock.cribspot.test", "wrong-password")).status).toBe(401);
    const locked = await login("ok@lock.cribspot.test", PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe("ACCOUNT_LOCKED");
    expect(locked.body.message).toMatch(/15 minutes/);
    // another account is unaffected
    expect((await login("banned@lock.cribspot.test", "wrong-password")).status).toBe(401);
    // unknown emails lock the same way (no enumeration)
    for (let i = 0; i < 10; i++) await login("nobody@lock.cribspot.test", "wrong-password");
    const ghost = await login("nobody@lock.cribspot.test", "wrong-password");
    expect(ghost.status).toBe(429);
    expect(ghost.body.code).toBe("ACCOUNT_LOCKED");
    // the stored key is a hash, never the address
    expect(JSON.stringify(await prisma.loginThrottle.findMany())).not.toContain("@");
  });

  it("the lock ends after 15 minutes; a success clears earlier failures", async () => {
    for (let i = 0; i < 9; i++) await login("ok@lock.cribspot.test", "wrong-password");
    expect((await login("ok@lock.cribspot.test", PASSWORD)).status).toBe(200);
    expect(await prisma.loginThrottle.count()).toBe(0);
    for (let i = 0; i < 10; i++) await login("ok@lock.cribspot.test", "wrong-password");
    await prisma.loginThrottle.update({
      where: { key: throttleKey("ok@lock.cribspot.test") },
      data: { lockedUntil: new Date(Date.now() - 1000), windowStart: new Date(Date.now() - 16 * 60_000) },
    });
    expect((await login("ok@lock.cribspot.test", PASSWORD)).status).toBe(200);
  });

  it("parallel failures are all counted", async () => {
    await Promise.all(Array.from({ length: 10 }, () => login("ok@lock.cribspot.test", "wrong-password")));
    expect((await prisma.loginThrottle.findUniqueOrThrow({ where: { key: throttleKey("ok@lock.cribspot.test") } })).failures).toBe(10);
    expect((await login("ok@lock.cribspot.test", PASSWORD)).status).toBe(429);
  });
});
