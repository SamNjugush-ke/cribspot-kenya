// W3-1 (A-49, §17.9): BnB Stays feature flag. Every BnB route answers 404 while BnB is off.
import express from "express";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { BNB_PREFIXES, bnbConfig, requireBnb } from "../src/modules/stays/bnbFlag";
import { prisma, truncateAll } from "./support/db";

const original = env.FEATURE_BNB;
beforeEach(async () => {
  await truncateAll();
});
afterEach(() => {
  env.FEATURE_BNB = original;
});
afterAll(async () => {
  await prisma.$disconnect();
});

const probe = () => {
  const app = express();
  app.use(BNB_PREFIXES, requireBnb);
  app.get("/api/stays", (_req, res) => res.json({ reached: true }));
  return app;
};

describe("BnB feature flag", () => {
  it("FEATURE_BNB off → every BnB prefix answers 404 NOT_FOUND on the real app; other routes unaffected", async () => {
    env.FEATURE_BNB = undefined;
    const app = createApp();
    for (const p of BNB_PREFIXES) {
      for (const method of ["get", "post", "patch", "delete"] as const) {
        const r = await request(app)[method](`${p}/x`);
        expect(r.status, `${method} ${p}`).toBe(404);
        expect(r.body.error.code).toBe("NOT_FOUND");
      }
    }
    expect((await request(app).get("/api/health")).status).toBe(200);
  });

  it("FEATURE_BNB on → the request reaches the router; SystemSetting bnb.enabled=false turns it off at runtime", async () => {
    env.FEATURE_BNB = "true";
    expect((await request(probe()).get("/api/stays")).body).toEqual({ reached: true });
    await prisma.systemSetting.create({ data: { brandName: "CribSpot", supportEmail: "s@x.test", config: { bnb: { enabled: false } } } });
    expect((await request(probe()).get("/api/stays")).status).toBe(404);
    env.FEATURE_BNB = "false";
    await prisma.systemSetting.updateMany({ data: { config: { bnb: { enabled: true } } } });
    expect((await request(probe()).get("/api/stays")).status).toBe(404);
  });

  it("settings defaults and bounds", async () => {
    expect(await bnbConfig()).toEqual({ enabled: true, hostCancellationReview: { count: 3, days: 90 } });
    await prisma.systemSetting.create({ data: { brandName: "C", supportEmail: "s@x.test", config: { bnb: { hostCancellationReview: { count: 5, days: -1 } } } } });
    expect((await bnbConfig()).hostCancellationReview).toEqual({ count: 5, days: 90 });
  });
});
