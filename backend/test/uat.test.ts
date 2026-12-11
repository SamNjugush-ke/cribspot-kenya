import { afterAll, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { seedUatAccounts, seedUatBnbPackage, topUpUatBnbPackage, UAT_BNB_PLAN, UAT_DOMAIN, UAT_ROLES } from "../scripts/uat/seedUat";
import { prisma, truncateAll } from "./support/db";

const credentialsFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cribspot-uat-")), "accounts.local.json");

afterAll(async () => {
  fs.rmSync(path.dirname(credentialsFile), { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("UAT accounts (T-015)", () => {
  beforeEach(async () => {
    await truncateAll();
    fs.rmSync(credentialsFile, { force: true });
  });

  it("creates one verified account per role on the reserved domain", async () => {
    const r = await seedUatAccounts({ prisma, credentialsFile, nodeEnv: "development" });
    expect(r.created).toHaveLength(6);
    const users = await prisma.user.findMany({ where: { email: { endsWith: `@${UAT_DOMAIN}` } } });
    expect(users.map((u) => u.role).sort()).toEqual([...UAT_ROLES].sort());
    expect(users.every((u) => u.emailVerified && !u.isBanned)).toBe(true);
    const creds = JSON.parse(fs.readFileSync(credentialsFile, "utf8"));
    expect(creds).toHaveLength(6);
    expect(creds.every((c: { password: string }) => c.password.length >= 20)).toBe(true);
    // W6-0: every UAT account has a fake 2547000009xx phone.
    expect(r.phones).toEqual({ set: 6, kept: 0, taken: 0 });
    expect(users.every((u) => /^2547000009\d\d$/.test(u.phone ?? ""))).toBe(true);
  });

  it("keeps an existing phone and never takes a number someone else holds", async () => {
    await seedUatAccounts({ prisma, credentialsFile, nodeEnv: "development" });
    await prisma.user.update({ where: { email: `uat-lister@${UAT_DOMAIN}` }, data: { phone: "254711111111" } });
    await prisma.user.update({ where: { email: `uat-agent@${UAT_DOMAIN}` }, data: { phone: null } });
    await prisma.user.create({ data: { name: "Other", email: "other@example.test", password: "x", phone: "254700000993" } });
    const r = await seedUatAccounts({ prisma, credentialsFile, nodeEnv: "development" });
    expect(r.phones).toEqual({ set: 0, kept: 5, taken: 1 });
    expect((await prisma.user.findUnique({ where: { email: `uat-lister@${UAT_DOMAIN}` } }))?.phone).toBe("254711111111");
  });

  it("is idempotent: a second run changes nothing", async () => {
    await seedUatAccounts({ prisma, credentialsFile, nodeEnv: "development" });
    const before = fs.readFileSync(credentialsFile, "utf8");
    const hashesBefore = (await prisma.user.findMany({ orderBy: { email: "asc" } })).map((u) => u.password);

    const r = await seedUatAccounts({ prisma, credentialsFile, nodeEnv: "development" });
    expect(r).toEqual({ created: [], unchanged: expect.any(Array), reset: [], phones: { set: 0, kept: 6, taken: 0 } });
    expect(r.unchanged).toHaveLength(6);
    expect(await prisma.user.count()).toBe(6);
    expect(fs.readFileSync(credentialsFile, "utf8")).toBe(before);
    expect((await prisma.user.findMany({ orderBy: { email: "asc" } })).map((u) => u.password)).toEqual(hashesBefore);
  });

  it("refuses to run with NODE_ENV=production, before touching the database", async () => {
    await expect(seedUatAccounts({ prisma, credentialsFile, nodeEnv: "production" })).rejects.toThrow(
      "refusing to run with NODE_ENV=production"
    );
    expect(await prisma.user.count()).toBe(0);
    expect(fs.existsSync(credentialsFile)).toBe(false);
  });

  it("H-029: gives the UAT lister one active MIXED package with BnB allowances, once; the plan is not for sale", async () => {
    await seedUatAccounts({ prisma, credentialsFile, nodeEnv: "development" });
    const first = await seedUatBnbPackage({ prisma, nodeEnv: "development" });
    expect(first).toMatchObject({ plan: "created", subscription: "created", renterPhone: "unchanged" });
    expect(await seedUatBnbPackage({ prisma, nodeEnv: "development" })).toEqual({ planId: first.planId, plan: "unchanged", subscription: "unchanged", renterPhone: "unchanged" });
    const plan = await prisma.subscriptionPlan.findUniqueOrThrow({ where: { name: UAT_BNB_PLAN } });
    expect(plan).toMatchObject({ scope: "MIXED", stayListings: 5, stayFeatured: 2, isActive: false });
    const subs = await prisma.subscription.findMany({ where: { planId: plan.id } });
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ isActive: true, remainingStayListings: 5, remainingStayFeatured: 2 });
  });

  it("U-5: a renamed plan put on sale by an admin is found again, never duplicated and never switched back to inactive", async () => {
    await seedUatAccounts({ prisma, credentialsFile, nodeEnv: "development" });
    const first = await seedUatBnbPackage({ prisma, nodeEnv: "development" });
    await prisma.subscriptionPlan.update({ where: { id: first.planId }, data: { name: "Mixed Starter (Rentals + BnB)", isActive: true } });
    const again = await seedUatBnbPackage({ prisma, nodeEnv: "development" });
    expect(again).toMatchObject({ planId: first.planId, plan: "unchanged", subscription: "unchanged" });
    await topUpUatBnbPackage({ prisma, nodeEnv: "development" });
    expect(await prisma.subscriptionPlan.count({ where: { scope: "MIXED" } })).toBe(1);
    expect(await prisma.subscriptionPlan.findUniqueOrThrow({ where: { id: first.planId } })).toMatchObject({ name: "Mixed Starter (Rentals + BnB)", isActive: true });
  });

  it("H-029: the BnB package step refuses NODE_ENV=production before touching the database", async () => {
    await expect(seedUatBnbPackage({ prisma, nodeEnv: "production" })).rejects.toThrow("refusing to run with NODE_ENV=production");
    expect(await prisma.subscriptionPlan.count({ where: { name: UAT_BNB_PLAN } })).toBe(0);
  });

  it("--top-up: resets only the seeded subscription's remaining allowances and keeps it active", async () => {
    await seedUatAccounts({ prisma, credentialsFile, nodeEnv: "development" });
    await seedUatBnbPackage({ prisma, nodeEnv: "development" });
    const plan = await prisma.subscriptionPlan.findUniqueOrThrow({ where: { name: UAT_BNB_PLAN } });
    const lister = await prisma.user.findFirstOrThrow({ where: { role: "LISTER", email: { endsWith: UAT_DOMAIN } } });
    const sub = await prisma.subscription.findFirstOrThrow({ where: { planId: plan.id } });
    await prisma.subscription.update({ where: { id: sub.id }, data: { remainingStayListings: 0, remainingStayFeatured: 0, remainingListings: 0, expiresAt: new Date(Date.now() + 86_400_000) } });
    const other = await prisma.subscriptionPlan.create({ data: { name: "Other plan", price: 1, durationInDays: 30, totalListings: 3, featuredListings: 1 } });
    const otherSub = await prisma.subscription.create({ data: { userId: lister.id, planId: other.id, expiresAt: new Date(Date.now() + 86_400_000), remainingListings: 0, remainingFeatured: 0, isActive: true } });

    const r = await topUpUatBnbPackage({ prisma, nodeEnv: "development" });
    expect(r).toEqual({ subscription: "topped-up", remaining: { listings: 1, featured: 0, stayListings: 5, stayFeatured: 2 } });
    const after = await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } });
    expect(after).toMatchObject({ isActive: true, remainingListings: 1, remainingStayListings: 5, remainingStayFeatured: 2 });
    expect(after.expiresAt.getTime()).toBeGreaterThan(Date.now() + 80 * 86_400_000);
    expect(await prisma.subscription.findUniqueOrThrow({ where: { id: otherSub.id } })).toMatchObject({ remainingListings: 0 });
    expect(await prisma.subscription.count({ where: { planId: plan.id } })).toBe(1);
  });

  it("--top-up refuses NODE_ENV=production before touching the database", async () => {
    await expect(topUpUatBnbPackage({ prisma, nodeEnv: "production" })).rejects.toThrow("refusing to run with NODE_ENV=production");
    expect(await prisma.subscriptionPlan.count()).toBe(0);
  });
});
