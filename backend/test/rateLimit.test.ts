// T-036 (R-H6): effective rate limits, keyed on the real client IP (trust proxy).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp, trustProxySetting } from "../src/app";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const EMAIL = "rl@rl.cribspot.test";

beforeAll(async () => {
  await truncateAll();
  await prisma.user.create({ data: { name: "RL", email: EMAIL, password: await bcrypt.hash("right-password-1", 4), role: "LISTER" } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

const login = (ip: string, password: string, email = EMAIL) =>
  request(app).post("/api/auth/login").set("X-Forwarded-For", ip).send({ email, password });
// Failed attempts use a different unknown email each time, so the per-account lockout (T-053,
// tested in loginLockout.test.ts) never fires first: these tests isolate the per-IP limiter.
let n = 0;
const other = () => `nobody-${n++}@rl.cribspot.test`;

describe("login", () => {
  it("the 21st failed login in the window from one client → 429; another client is unaffected", async () => {
    for (let i = 0; i < 20; i++) expect((await login("10.0.0.1", "wrong-password", other())).status).toBe(401);
    const blocked = await login("10.0.0.1", "wrong-password", other());
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({ code: "RATE_LIMITED" });
    expect((await login("10.0.0.2", "wrong-password", other())).status).toBe(401);
  });

  it("successful sign-ins are not counted", async () => {
    for (let i = 0; i < 22; i++) expect((await login("10.0.0.3", "right-password-1")).status).toBe(200);
  });

  it("a forged X-Forwarded-For prefix does not change the bucket", async () => {
    for (let i = 0; i < 20; i++) await login("6.6.6.6, 10.0.0.4", "wrong-password", other());
    // same real hop (10.0.0.4), different forged prefix: still blocked
    expect((await login("7.7.7.7, 10.0.0.4", "wrong-password", other())).status).toBe(429);
  });
});

describe("account endpoints", () => {
  it("forgot-password: the 11th request in the window → 429", async () => {
    for (let i = 0; i < 10; i++) {
      expect((await request(app).post("/api/auth/forgot-password").set("X-Forwarded-For", "10.0.1.1").send({ email: EMAIL })).status).toBe(200);
    }
    expect((await request(app).post("/api/auth/forgot-password").set("X-Forwarded-For", "10.0.1.1").send({ email: EMAIL })).status).toBe(429);
  });
});

describe("writes under /api/properties and /api/payments", () => {
  it("the limiter runs before the routers: the 31st write in a minute → 429; reads are not limited", async () => {
    for (let i = 0; i < 35; i++) expect((await request(app).get("/api/properties").set("X-Forwarded-For", "10.0.2.1")).status).toBe(200);
    for (let i = 0; i < 30; i++) expect((await request(app).post("/api/properties").set("X-Forwarded-For", "10.0.2.1").send({})).status).toBe(401);
    expect((await request(app).post("/api/properties").set("X-Forwarded-For", "10.0.2.1").send({})).status).toBe(429);
  });

  it("M-PESA callbacks are never rate-limited", async () => {
    for (let i = 0; i < 35; i++) {
      expect((await request(app).post("/api/payments/mpesa/callback").set("X-Forwarded-For", "10.0.3.1").send({})).status).toBe(400);
    }
  });
});

describe("trust proxy", () => {
  it("production trusts exactly one hop; the client's own X-Forwarded-For entries never win", async () => {
    expect(trustProxySetting("production")).toBe(1);
    expect(trustProxySetting("development")).toBe("loopback");
    for (const setting of [trustProxySetting("production"), trustProxySetting("development")]) {
      const a = express();
      a.set("trust proxy", setting);
      a.get("/ip", (req, res) => res.json({ ip: req.ip }));
      const r = await request(a).get("/ip").set("X-Forwarded-For", "6.6.6.6, 203.0.113.9");
      expect(r.body.ip, String(setting)).toBe("203.0.113.9");
    }
  });
});
