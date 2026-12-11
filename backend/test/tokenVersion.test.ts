// T-031 (R-H9): DB-fresh roles and token revocation via User.tokenVersion.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Role } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { hashToken } from "../src/utils/tokens";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const PASSWORD = "original-pass-1";

async function make(name: string, role: Role) {
  const u = await prisma.user.create({
    data: { name, email: `${name}@tv.cribspot.test`, password: await bcrypt.hash(PASSWORD, 4), role },
  });
  return { id: u.id, email: u.email };
}
const bearer = (claims: Record<string, unknown>) => `Bearer ${generateToken(claims)}`;
const me = (auth: string) => request(app).get("/api/auth/me").set("Authorization", auth);

let superA: { id: string; email: string };

beforeEach(async () => {
  await truncateAll();
  superA = await make("super", "SUPER_ADMIN");
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("session compatibility", () => {
  it("a token issued before T-031 (no tv) still works; login issues a token carrying tv", async () => {
    const l = await make("lister", "LISTER");
    expect((await me(bearer({ id: l.id, role: "LISTER" }))).status).toBe(200);

    const login = await request(app).post("/api/auth/login").send({ email: l.email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect((jwt.decode(login.body.token) as { tv?: number }).tv).toBe(0);
    expect((await me(`Bearer ${login.body.token}`)).status).toBe(200);
  });
});

describe("revocation", () => {
  it("a password reset (email link) revokes old tokens: 401 TOKEN_REVOKED", async () => {
    const l = await make("lister", "LISTER");
    const old = bearer({ id: l.id, role: "LISTER" });
    await prisma.passwordResetToken.create({
      data: { userId: l.id, tokenHash: hashToken("reset-token-abc"), expiresAt: new Date(Date.now() + 600_000) },
    });
    expect((await request(app).post("/api/auth/reset-password").send({ token: "reset-token-abc", password: "brand-new-pass-1" })).status).toBe(200);
    const r = await me(old);
    expect(r.status).toBe(401);
    expect(r.body.code).toBe("TOKEN_REVOKED");
    // also on a verifyToken-only route
    expect((await request(app).get("/api/messages/unread-count").set("Authorization", old)).status).toBe(401);
    // a fresh login works
    const login = await request(app).post("/api/auth/login").send({ email: l.email, password: "brand-new-pass-1" });
    expect((await me(`Bearer ${login.body.token}`)).status).toBe(200);
  });

  it("an admin password reset, a role change and a ban each revoke the target's tokens", async () => {
    const admin = bearer({ id: superA.id, role: "SUPER_ADMIN" });
    const a = await make("a", "LISTER");
    const b = await make("b", "LISTER");
    const c = await make("c", "LISTER");
    const [ta, tb, tc] = [a, b, c].map((u) => bearer({ id: u.id, role: "LISTER" }));

    await request(app).patch(`/api/admin/users/${a.id}/password`).set("Authorization", admin).send({ newPassword: "new-pass-123" }).expect(200);
    await request(app).patch(`/api/admin/users/${b.id}/role`).set("Authorization", admin).send({ role: "EDITOR" }).expect(200);
    await request(app).patch(`/api/admin/users/${c.id}/ban`).set("Authorization", admin).send({ isBanned: true }).expect(200);

    for (const t of [ta, tb, tc]) {
      const r = await me(t);
      expect(r.status).toBe(401);
      expect(r.body.code).toBe("TOKEN_REVOKED");
    }
  });
});

describe("DB-fresh role", () => {
  it("a demotion takes effect immediately even without revocation (permission and role checks)", async () => {
    const a = await make("admin", "ADMIN");
    const token = bearer({ id: a.id, role: "ADMIN" });
    expect((await request(app).get("/api/admin/users").set("Authorization", token)).status).toBe(200);
    await prisma.user.update({ where: { id: a.id }, data: { role: "LISTER" } }); // no tokenVersion change
    expect((await request(app).get("/api/admin/users").set("Authorization", token)).status).toBe(403);
    // requireRole route (CMS media is EDITOR/ADMIN/SUPER_ADMIN)
    expect((await request(app).get("/api/uploads").query({ dir: "blog" }).set("Authorization", token)).status).toBe(403);
  });

  it("a forged SUPER_ADMIN claim does not trigger the permission bypass", async () => {
    const l = await make("lister", "LISTER");
    const forged = bearer({ id: l.id, role: "SUPER_ADMIN" });
    expect((await request(app).get("/api/admin/users").set("Authorization", forged)).status).toBe(403);
    expect((await request(app).get("/api/uploads").query({ dir: "blog" }).set("Authorization", forged)).status).toBe(403);
  });
});
