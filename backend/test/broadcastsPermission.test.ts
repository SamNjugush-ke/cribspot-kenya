// A-67 (H-042): /api/admin/broadcasts needs SEND_ANNOUNCEMENTS — an admin without it 403, with it 200,
// the super admin 200 (through "all").
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
type U = { id: string; auth: string };

async function make(name: string, role: Role): Promise<U> {
  const u = await prisma.user.create({
    data: { name, email: `${name}@broadcast.cribspot.test`, password: await bcrypt.hash("original-pass-1", 4), role },
  });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
}

let superA: U, admin: U;
beforeEach(async () => {
  await truncateAll();
  superA = await make("super", "SUPER_ADMIN");
  admin = await make("admin", "ADMIN");
});
afterAll(async () => {
  await truncateAll();
});

describe("announcements permission (A-67)", () => {
  it("history: admin without SEND_ANNOUNCEMENTS 403, with it 200, super admin 200", async () => {
    expect((await request(app).get("/api/admin/broadcasts/history").set("Authorization", admin.auth)).status).toBe(403);
    await prisma.userPermissionOverride.create({ data: { userId: admin.id, permission: "SEND_ANNOUNCEMENTS", allow: true } });
    expect((await request(app).get("/api/admin/broadcasts/history").set("Authorization", admin.auth)).status).toBe(200);
    expect((await request(app).get("/api/admin/broadcasts/history").set("Authorization", superA.auth)).status).toBe(200);
  });

  it("send: admin without SEND_ANNOUNCEMENTS 403 and nothing is created", async () => {
    const before = await prisma.notification.count();
    const r = await request(app)
      .post("/api/admin/broadcasts/send")
      .set("Authorization", admin.auth)
      .send({ subject: "Hi", content: "News", channels: { inApp: true, email: false }, audience: { roles: ["LISTER"] } });
    expect(r.status).toBe(403);
    expect(await prisma.notification.count()).toBe(before);
  });
});
