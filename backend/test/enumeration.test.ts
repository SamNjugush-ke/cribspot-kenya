// T-032 (R-H3): no user enumeration through the user list, recipient validation, forgot-password
// or resend-verification. Mail is never sent in tests (SMTP host is smtp.invalid; sending is
// in the background and its failure is never revealed).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();

async function make(name: string, role: Role, extra: { emailVerified?: boolean } = {}) {
  const u = await prisma.user.create({
    data: { name, email: `${name}@enum.cribspot.test`, password: await bcrypt.hash("x".repeat(12), 4), role, ...extra },
  });
  return { id: u.id, email: u.email, auth: `Bearer ${generateToken({ id: u.id, role })}` };
}

beforeEach(async () => {
  await truncateAll();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/users", () => {
  it("a renter or lister gets 403; an admin gets the list without admin accounts; a super admin sees all", async () => {
    const renter = await make("renter", "RENTER");
    const lister = await make("lister", "LISTER");
    const admin = await make("admin", "ADMIN");
    const sup = await make("super", "SUPER_ADMIN");
    expect((await request(app).get("/api/users").set("Authorization", renter.auth)).status).toBe(403);
    expect((await request(app).get("/api/users").set("Authorization", lister.auth)).status).toBe(403);
    const a = await request(app).get("/api/users").set("Authorization", admin.auth);
    expect(a.status).toBe(200);
    expect(a.body.map((u: { role: string }) => u.role).sort()).toEqual(["LISTER", "RENTER"]);
    const s = await request(app).get("/api/users").set("Authorization", sup.auth);
    expect(s.body).toHaveLength(4);
  });
});

describe("recipient validation", () => {
  it("answers { ok } only: no name, email, role or id of the recipient", async () => {
    const me = await make("me", "RENTER");
    const other = await make("other", "SUPER_ADMIN");
    const r = await request(app).get("/api/messages/validate-recipient").query({ email: other.email }).set("Authorization", me.auth);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    const missing = await request(app).get("/api/messages/validate-recipient").query({ email: "nobody@enum.cribspot.test" }).set("Authorization", me.auth);
    expect(missing.status).toBe(404);
    expect(missing.body.ok).toBe(false);
    expect(JSON.stringify(missing.body)).not.toContain("@");
  });
});

describe("forgot-password and resend-verification", () => {
  it("identical responses for an unknown, a verified and an unverified email", async () => {
    const verified = await make("verified", "LISTER");
    const unverified = await make("unverified", "LISTER", { emailVerified: false });
    for (const path of ["/api/auth/forgot-password", "/api/auth/resend-verification"]) {
      const answers = [];
      for (const email of ["nobody@enum.cribspot.test", verified.email, unverified.email]) {
        const r = await request(app).post(path).send({ email });
        answers.push({ status: r.status, body: r.body });
      }
      expect(answers[0].status, path).toBe(200);
      expect(answers[1], path).toEqual(answers[0]);
      expect(answers[2], path).toEqual(answers[0]);
    }
    // the right next step was still prepared for real accounts
    expect(await prisma.passwordResetToken.count({ where: { userId: verified.id } })).toBe(1);
    expect(await prisma.emailVerificationToken.count({ where: { userId: unverified.id } })).toBe(1);
  });
});
