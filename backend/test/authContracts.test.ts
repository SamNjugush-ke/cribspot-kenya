// T-039a: auth contracts (validated + documented) and D-38 (min 10 characters for new and reset passwords).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { generateOpenApiDocument } from "../src/lib/openapi/document";
import { generateToken } from "../src/utils/jwt";
import { hashToken } from "../src/utils/tokens";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let ipSeq = 0;
/** A fresh client IP per request, so the account limiter (10 / 15 min) never interferes. */
const post = (path: string, body: unknown) => request(app).post(path).set("X-Forwarded-For", `10.7.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`).send(body as object);

const signupBody = (over: Record<string, unknown> = {}) => ({
  name: "New Person",
  email: `new${ipSeq}@auth.cribspot.test`,
  password: "ten-chars!",
  phone: `07${String(10_000_000 + ipSeq).slice(-8)}`,
  role: "LISTER",
  ...over,
});

beforeEach(async () => {
  await truncateAll();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("signup (D-38)", () => {
  it("a 9-character password → 400 with the clear message; 10 characters → 201", async () => {
    const short = await post("/api/auth/signup", signupBody({ password: "nine-char" }));
    expect(short.status).toBe(400);
    expect(short.body).toEqual({ message: "Password must be at least 10 characters." });
    expect(await prisma.user.count()).toBe(0);
    const ok = await post("/api/auth/signup", signupBody());
    expect(ok.status).toBe(201);
    expect(ok.body.user.role).toBe("LISTER");
  });

  it("missing fields and invalid email keep clear messages; privileged roles still become RENTER", async () => {
    expect((await post("/api/auth/signup", signupBody({ name: "" }))).body).toEqual({ message: "name, email and password are required" });
    expect((await post("/api/auth/signup", signupBody({ email: "not-an-email" }))).body).toEqual({ message: "Please enter a valid email address." });
    const r = await post("/api/auth/signup", signupBody({ role: "SUPER_ADMIN" }));
    expect(r.status).toBe(201);
    expect(r.body.user.role).toBe("RENTER");
  });
});

describe("reset password (D-38) and existing passwords", () => {
  it("a 9-character new password → 400 and the token stays unused; 10 → 200", async () => {
    const u = await prisma.user.create({ data: { name: "U", email: "u@auth.cribspot.test", password: await bcrypt.hash("old", 4), role: "LISTER" } });
    await prisma.passwordResetToken.create({ data: { userId: u.id, tokenHash: hashToken("tok-123"), expiresAt: new Date(Date.now() + 600_000) } });
    const short = await post("/api/auth/reset-password", { token: "tok-123", password: "nine-char" });
    expect(short.status).toBe(400);
    expect(short.body).toEqual({ message: "Password must be at least 10 characters." });
    expect((await prisma.passwordResetToken.findFirstOrThrow()).usedAt).toBeNull();
    expect((await post("/api/auth/reset-password", {})).body).toEqual({ message: "token and password are required" });
    expect((await post("/api/auth/reset-password", { token: "tok-123", password: "ten-chars!" })).status).toBe(200);
  });

  it("an existing short password still signs in (D-38 applies to new passwords only)", async () => {
    await prisma.user.create({ data: { name: "Old", email: "old@auth.cribspot.test", password: await bcrypt.hash("abc123", 4), role: "LISTER" } });
    expect((await post("/api/auth/login", { email: "old@auth.cribspot.test", password: "abc123" })).status).toBe(200);
  });

  it("admin-set passwords need 10 characters too (reset and account creation)", async () => {
    const sup = await prisma.user.create({ data: { name: "S", email: "s@auth.cribspot.test", password: "x", role: "SUPER_ADMIN" } });
    const target = await prisma.user.create({ data: { name: "T", email: "t@auth.cribspot.test", password: "x", role: "LISTER" } });
    const auth = `Bearer ${generateToken({ id: sup.id, role: "SUPER_ADMIN" })}`;
    expect((await request(app).patch(`/api/admin/users/${target.id}/password`).set("Authorization", auth).send({ newPassword: "nine-char" })).status).toBe(400);
    expect((await request(app).post("/api/admin/users").set("Authorization", auth).send({ name: "N", email: "n@auth.cribspot.test", role: "LISTER", password: "nine-char" })).status).toBe(400);
    expect((await request(app).patch(`/api/admin/users/${target.id}/password`).set("Authorization", auth).send({ newPassword: "ten-chars!" })).status).toBe(200);
  });
});

describe("other auth contracts", () => {
  it("validation keeps the historical messages", async () => {
    expect((await request(app).get("/api/auth/verify-email")).body).toEqual({ message: "Missing token" });
    expect((await post("/api/auth/forgot-password", {})).body).toEqual({ message: "email is required" });
    expect((await post("/api/auth/resend-verification", { email: "" })).body).toEqual({ message: "email is required" });
  });

  it("all seven auth operations are documented in OpenAPI", () => {
    const doc = generateOpenApiDocument() as { paths: Record<string, Record<string, unknown>> };
    for (const [path, method] of [
      ["/api/auth/signup", "post"],
      ["/api/auth/login", "post"],
      ["/api/auth/me", "get"],
      ["/api/auth/verify-email", "get"],
      ["/api/auth/resend-verification", "post"],
      ["/api/auth/forgot-password", "post"],
      ["/api/auth/reset-password", "post"],
    ]) {
      expect(doc.paths[path]?.[method], `${method} ${path}`).toBeDefined();
    }
  });
});
