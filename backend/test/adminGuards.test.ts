// T-030 (R-H1, R-M20): admin escalation guards, audit of role changes and bans, audit export permission.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
type U = { id: string; auth: string; role: Role };
let superA: U, admin1: U, admin2: U, lister: U;

async function make(name: string, role: Role, tokenRole: Role = role): Promise<U> {
  const u = await prisma.user.create({
    data: { name, email: `${name}@guard.cribspot.test`, password: await bcrypt.hash("original-pass-1", 4), role },
  });
  return { id: u.id, role, auth: `Bearer ${generateToken({ id: u.id, role: tokenRole })}` };
}

const audits = (action: string, targetId: string) => prisma.auditLog.count({ where: { action, targetId } });

beforeEach(async () => {
  await truncateAll();
  superA = await make("super", "SUPER_ADMIN");
  admin1 = await make("admin1", "ADMIN");
  admin2 = await make("admin2", "ADMIN");
  lister = await make("lister", "LISTER");
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("impersonation", () => {
  it("an ADMIN cannot impersonate an ADMIN or SUPER_ADMIN; can impersonate a lister", async () => {
    for (const target of [admin2, superA]) {
      const r = await request(app).post(`/api/admin/users/${target.id}/impersonate`).set("Authorization", admin1.auth);
      expect(r.status, target.role).toBe(403);
      expect(r.body.token).toBeUndefined();
    }
    const ok = await request(app).post(`/api/admin/users/${lister.id}/impersonate`).set("Authorization", admin1.auth);
    expect(ok.status).toBe(200);
    expect(typeof ok.body.token).toBe("string");
  });

  it("a SUPER_ADMIN can impersonate an ADMIN", async () => {
    const r = await request(app).post(`/api/admin/users/${admin2.id}/impersonate`).set("Authorization", superA.auth);
    expect(r.status).toBe(200);
  });
});

describe("password reset", () => {
  it("an ADMIN cannot reset a SUPER_ADMIN's or ADMIN's password (unchanged); a SUPER_ADMIN can", async () => {
    for (const target of [superA, admin2]) {
      const r = await request(app)
        .patch(`/api/admin/users/${target.id}/password`)
        .set("Authorization", admin1.auth)
        .send({ newPassword: "attacker-chosen-1" });
      expect(r.status, target.role).toBe(403);
      const u = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
      expect(await bcrypt.compare("original-pass-1", u.password)).toBe(true);
    }
    expect((await request(app).patch(`/api/admin/users/${lister.id}/password`).set("Authorization", admin1.auth).send({ newPassword: "new-pass-123" })).status).toBe(200);
    expect((await request(app).patch(`/api/admin/users/${admin1.id}/password`).set("Authorization", superA.auth).send({ newPassword: "new-pass-123" })).status).toBe(200);
  });
});

describe("role changes", () => {
  it("an ADMIN cannot grant ADMIN/SUPER_ADMIN or change an admin's role; non-admin changes are audited", async () => {
    const up = await request(app).patch(`/api/admin/users/${lister.id}/role`).set("Authorization", admin1.auth).send({ role: "SUPER_ADMIN" });
    expect(up.status).toBe(403);
    const down = await request(app).patch(`/api/admin/users/${admin2.id}/role`).set("Authorization", admin1.auth).send({ role: "LISTER" });
    expect(down.status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin2.id } })).role).toBe("ADMIN");

    const ok = await request(app).patch(`/api/admin/users/${lister.id}/role`).set("Authorization", admin1.auth).send({ role: "EDITOR" });
    expect(ok.status).toBe(200);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "USER_ROLE_CHANGED", targetId: lister.id } });
    expect(log.actorId).toBe(admin1.id);
    expect(log.metadata).toMatchObject({ from: "LISTER", to: "EDITOR" });
  });

  it("a SUPER_ADMIN can grant ADMIN (audited)", async () => {
    const r = await request(app).patch(`/api/admin/users/${lister.id}/role`).set("Authorization", superA.auth).send({ role: "ADMIN" });
    expect(r.status).toBe(200);
    expect(await audits("USER_ROLE_CHANGED", lister.id)).toBe(1);
  });

  it("the guard uses the DB role: a token claiming SUPER_ADMIN for a DB ADMIN is still refused", async () => {
    const forged = { ...admin1, auth: `Bearer ${generateToken({ id: admin1.id, role: "SUPER_ADMIN" })}` };
    const r = await request(app).patch(`/api/admin/users/${lister.id}/role`).set("Authorization", forged.auth).send({ role: "SUPER_ADMIN" });
    expect(r.status).toBe(403);
  });
});

describe("bans", () => {
  it("an ADMIN cannot ban an ADMIN; bans and unbans of others are audited", async () => {
    expect((await request(app).patch(`/api/admin/users/${admin2.id}/ban`).set("Authorization", admin1.auth).send({ isBanned: true })).status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin2.id } })).isBanned).toBe(false);

    expect((await request(app).patch(`/api/admin/users/${lister.id}/ban`).set("Authorization", admin1.auth).send({ isBanned: true })).status).toBe(200);
    expect((await request(app).patch(`/api/admin/users/${lister.id}/ban`).set("Authorization", admin1.auth).send({ isBanned: false })).status).toBe(200);
    expect(await audits("USER_BANNED", lister.id)).toBe(1);
    expect(await audits("USER_UNBANNED", lister.id)).toBe(1);
  });
});

describe("account creation", () => {
  it("an ADMIN cannot create an ADMIN or SUPER_ADMIN; a SUPER_ADMIN can (audited)", async () => {
    const body = (role: string, n: string) => ({ name: n, email: `${n}@guard.cribspot.test`, role, password: "x".repeat(12) });
    expect((await request(app).post("/api/admin/users").set("Authorization", admin1.auth).send(body("SUPER_ADMIN", "evil"))).status).toBe(403);
    expect(await prisma.user.count({ where: { email: "evil@guard.cribspot.test" } })).toBe(0);
    expect((await request(app).post("/api/admin/users").set("Authorization", admin1.auth).send(body("NOT_A_ROLE", "bad"))).status).toBe(400);

    const ok = await request(app).post("/api/admin/users").set("Authorization", superA.auth).send(body("ADMIN", "newadmin"));
    expect(ok.status).toBe(200);
    expect(await audits("ADMIN_USER_CREATED", ok.body.id)).toBe(1);
  });
});

describe("RBAC assignments", () => {
  it("an ADMIN holding EDIT_ROLE_DEFINITIONS still cannot change an admin's overrides", async () => {
    await prisma.userPermissionOverride.create({ data: { userId: admin1.id, permission: "EDIT_ROLE_DEFINITIONS", allow: true } });
    const r = await request(app)
      .put(`/api/access/users/${admin2.id}/overrides`)
      .set("Authorization", admin1.auth)
      .send({ allow: ["IMPERSONATE_USER"], deny: [] });
    expect(r.status).toBe(403);
    expect(await prisma.userPermissionOverride.count({ where: { userId: admin2.id } })).toBe(0);
    const ok = await request(app).put(`/api/access/users/${lister.id}/overrides`).set("Authorization", admin1.auth).send({ allow: [], deny: [] });
    expect(ok.status).toBe(200);
    expect(await audits("RBAC_OVERRIDES_UPDATED", lister.id)).toBe(1);
  });
});

describe("user list and audit export", () => {
  it("an ADMIN's user list excludes admin accounts; a SUPER_ADMIN sees all", async () => {
    const a = await request(app).get("/api/admin/users").set("Authorization", admin1.auth);
    expect(a.status).toBe(200);
    expect(a.body.map((u: { role: string }) => u.role)).not.toContain("SUPER_ADMIN");
    const s = await request(app).get("/api/admin/users").set("Authorization", superA.auth);
    expect(s.body).toHaveLength(4);
  });

  it("the audit export needs VIEW_SYSTEM_LOGS: ADMIN 403, SUPER_ADMIN 200", async () => {
    expect((await request(app).get("/api/admin/exports/audit").set("Authorization", admin1.auth)).status).toBe(403);
    expect((await request(app).get("/api/admin/exports/audit").set("Authorization", superA.auth)).status).toBe(200);
    // W4-B9 (U-26): the Reports screen previews every export as JSON.
    for (const tab of ["users", "listings", "payments", "subscriptions"]) {
      const r = await request(app).get(`/api/admin/exports/${tab}?format=json`).set("Authorization", admin1.auth);
      expect(r.status, tab).toBe(200);
      expect(Array.isArray(r.body.items), tab).toBe(true);
    }
  });
});
