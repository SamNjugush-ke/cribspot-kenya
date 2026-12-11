// T-042 (R-M19) and D-39: honest lister settings, password change, deactivation and reactivation.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { publishInTx } from "../src/modules/allowances/allowance.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const PASSWORD = "original-pass-1";
let lister: { id: string; auth: string; email: string };
let ipSeq = 0;
const ip = () => `10.2.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`;

beforeEach(async () => {
  await truncateAll();
  const u = await prisma.user.create({ data: { name: "Lister", email: "l@acc.cribspot.test", password: await bcrypt.hash(PASSWORD, 4), role: "LISTER" } });
  lister = { id: u.id, email: u.email, auth: `Bearer ${generateToken({ id: u.id, role: "LISTER" })}` };
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("profile", () => {
  it("saves name and a normalised phone; rejects an invalid phone and someone else's profile", async () => {
    const r = await request(app).patch(`/api/users/${lister.id}`).set("Authorization", lister.auth).send({ name: "  New Name ", phone: "0712 345 678" });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ name: "New Name", phone: "254712345678" });
    expect((await request(app).patch(`/api/users/${lister.id}`).set("Authorization", lister.auth).send({ phone: "12345" })).status).toBe(400);
    const other = await prisma.user.create({ data: { name: "O", email: "o@acc.cribspot.test", password: "x", role: "LISTER" } });
    expect((await request(app).patch(`/api/users/${other.id}`).set("Authorization", lister.auth).send({ name: "Hijack" })).status).toBe(403);
  });
});

describe("password change", () => {
  it("needs the current password; returns a working token and ends the old one", async () => {
    const wrong = await request(app).post("/api/users/me/password").set("Authorization", lister.auth).send({ currentPassword: "nope", newPassword: "brand-new-pass-1" });
    expect(wrong.status).toBe(400);
    const short = await request(app).post("/api/users/me/password").set("Authorization", lister.auth).send({ currentPassword: PASSWORD, newPassword: "short" });
    expect(short.status).toBe(400);
    const ok = await request(app).post("/api/users/me/password").set("Authorization", lister.auth).send({ currentPassword: PASSWORD, newPassword: "brand-new-pass-1" });
    expect(ok.status).toBe(200);
    expect((await request(app).get("/api/auth/me").set("Authorization", lister.auth)).status).toBe(401);
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${ok.body.token}`)).status).toBe(200);
  });
});

describe("deactivation (D-39)", () => {
  it("unpublishes the listings, blocks sign-in and every token; an admin reactivates", async () => {
    const plan = await prisma.subscriptionPlan.create({ data: { name: "P", price: 1, durationInDays: 30, totalListings: 2, featuredListings: 0 } });
    const sub = await prisma.subscription.create({ data: { userId: lister.id, planId: plan.id, startedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), remainingListings: 2, remainingFeatured: 0, isActive: true } });
    const p = await prisma.property.create({ data: { title: "Live", location: "L", description: "D", listerId: lister.id } });
    await prisma.$transaction((tx) => publishInTx(tx, lister.id, p.id));
    await prisma.property.create({ data: { title: "Draft", location: "L", description: "D", listerId: lister.id } });

    expect((await request(app).post("/api/users/me/deactivate").set("Authorization", lister.auth).send({ password: "wrong" })).status).toBe(400);
    const d = await request(app).post("/api/users/me/deactivate").set("Authorization", lister.auth).send({ password: PASSWORD });
    expect(d.status).toBe(200);
    expect(d.body.unpublished).toBe(1);
    expect((await prisma.property.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("UNPUBLISHED");
    expect((await prisma.property.findFirstOrThrow({ where: { title: "Draft" } })).status).toBe("DRAFT");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } })).remainingListings).toBe(1); // not returned

    expect((await request(app).get("/api/auth/me").set("Authorization", lister.auth)).status).toBe(401);
    const login = await request(app).post("/api/auth/login").set("X-Forwarded-For", ip()).send({ email: lister.email, password: PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.code).toBe("ACCOUNT_DEACTIVATED");
    // a fresh token for a deactivated account is refused too
    const fresh = `Bearer ${generateToken({ id: lister.id, role: "LISTER", tv: (await prisma.user.findUniqueOrThrow({ where: { id: lister.id } })).tokenVersion })}`;
    const meFresh = await request(app).get("/api/auth/me").set("Authorization", fresh);
    expect(meFresh.status).toBe(403);
    expect(meFresh.body.code).toBe("ACCOUNT_DEACTIVATED");

    const admin = await prisma.user.create({ data: { name: "A", email: "a@acc.cribspot.test", password: "x", role: "ADMIN" } });
    const adminAuth = `Bearer ${generateToken({ id: admin.id, role: "ADMIN" })}`;
    expect((await request(app).patch(`/api/admin/users/${lister.id}/reactivate`).set("Authorization", adminAuth)).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: "USER_REACTIVATED", targetId: lister.id } })).toBe(1);
    expect((await request(app).post("/api/auth/login").set("X-Forwarded-For", ip()).send({ email: lister.email, password: PASSWORD })).status).toBe(200);
    expect((await prisma.property.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("UNPUBLISHED");
  });
});
