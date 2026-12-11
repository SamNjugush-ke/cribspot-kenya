// T-039f (R-H10): strict validation of every route documented in modules/docs/remaining.docs.ts.
import express from "express";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { z, type ZodType } from "zod";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { REMAINING_OPS } from "../src/modules/docs/remaining.docs";
import { contractFor, remainingContracts } from "../src/lib/http/remainingContracts";
import { prisma, truncateAll } from "./support/db";

const checked = REMAINING_OPS.filter((op) => !op.validatedInRoute);
const examplePath = (p: string) => p.replace(/\{[A-Za-z0-9_]+\}/g, "x1");

/** Every string and array reachable in a request schema has an upper limit. */
function unbounded(schema: ZodType, at = "$"): string[] {
  const def = (schema as unknown as { def: Record<string, unknown> }).def;
  const type = def.type as string;
  const inner = (k: string) => unbounded(def[k] as ZodType, at);
  switch (type) {
    case "string":
      return (schema as unknown as { maxLength: number | null }).maxLength == null ? [at] : [];
    case "array": {
      const checks = (def.checks as { _zod: { def: { check: string } } }[] | undefined) ?? [];
      const own = checks.some((c) => c._zod.def.check === "max_length") ? [] : [at];
      return [...own, ...unbounded(def.element as ZodType, `${at}[]`)];
    }
    case "object":
      return Object.entries((schema as unknown as z.ZodObject).shape).flatMap(([k, v]) => unbounded(v as ZodType, `${at}.${k}`));
    case "optional":
    case "nullable":
    case "default":
    case "readonly":
      return inner("innerType");
    case "pipe":
      return inner("in");
    case "union":
      return (def.options as ZodType[]).flatMap((o) => unbounded(o, at));
    case "record":
      return [...unbounded(def.keyType as ZodType, `${at}{key}`)];
    default:
      return []; // boolean, number, enum, literal, unknown (bounded by the 100 KB body limit)
  }
}

describe("coverage of the documented-only routes", () => {
  it("every operation is checked by the contract middleware or validated by its own route", () => {
    expect(REMAINING_OPS.length).toBeGreaterThanOrEqual(100);
    for (const op of checked) {
      const hit = contractFor(op.m, examplePath(op.p));
      expect(hit?.c.op, `${op.m.toUpperCase()} ${op.p} does not resolve to its own contract`).toBe(op);
    }
  });

  it("every string and array in their query and JSON body schemas has a limit", () => {
    const problems: string[] = [];
    for (const op of REMAINING_OPS) {
      for (const [where, schema] of [["query", op.query], ["body", op.multipart ? undefined : op.body]] as const) {
        if (schema) for (const at of unbounded(schema)) problems.push(`${op.m.toUpperCase()} ${op.p} ${where} ${at}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("specific paths win over parameter paths, as in Express", () => {
    expect(contractFor("get", "/api/blogs/latest")!.c.op.p).toBe("/api/blogs/latest");
    expect(contractFor("get", "/api/blogs/comments")!.c.op.p).toBe("/api/blogs/comments");
    expect(contractFor("get", "/api/blogs/abc")!.c.op.p).toBe("/api/blogs/{id}");
    expect(contractFor("get", "/api/agents/me/profile")!.c.op.p).toBe("/api/agents/me/profile");
    expect(contractFor("get", "/api/properties")).toBeNull(); // validated elsewhere (T-039b)
  });
});

describe("unknown keys never reach the handler", () => {
  it("query and body are replaced by their parsed, stripped form", async () => {
    const probe = express();
    probe.use(express.json());
    probe.use(remainingContracts);
    probe.patch("/api/users/:id", (req, res) => res.json({ body: req.body }));
    probe.get("/api/blogs", (req, res) => res.json({ query: req.query }));
    const b = await request(probe).patch("/api/users/u1").set("Authorization", "Bearer x").send({ name: "Jane", role: "SUPER_ADMIN", isBanned: false });
    expect(b.body.body).toEqual({ name: "Jane" });
    const q = await request(probe).get("/api/blogs").query({ search: "rent", page: "2", admin: "1" });
    expect(q.body.query).toEqual({ search: "rent", page: "2" });
  });
});

describe("strict validation on the real app", () => {
  const app = createApp();
  let admin: string;
  let renter: { id: string; auth: string };

  beforeEach(async () => {
    await truncateAll();
    const a = await prisma.user.create({ data: { name: "S", email: "s@sv.cribspot.test", password: "x", role: "SUPER_ADMIN" } });
    admin = `Bearer ${generateToken({ id: a.id, role: "SUPER_ADMIN" })}`;
    const r = await prisma.user.create({ data: { name: "R", email: "r@sv.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "RENTER" } });
    renter = { id: r.id, auth: `Bearer ${generateToken({ id: r.id, role: "RENTER" })}` };
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("over-long values → 400 VALIDATION_ERROR with the endpoint's own error key; nothing changes", async () => {
    const name = await request(app).patch(`/api/users/${renter.id}`).set("Authorization", renter.auth).send({ name: "x".repeat(121) });
    expect(name.status).toBe(400);
    expect(name.body).toMatchObject({ code: "VALIDATION_ERROR", message: "name: Must be at most 120 characters." });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: renter.id } })).name).toBe("R");

    const created = await request(app).post("/api/admin/users").set("Authorization", admin).send({ email: "n@sv.cribspot.test", password: "a-long-pass-phrase", name: "y".repeat(121) });
    expect(created.status).toBe(400);
    expect(created.body.code).toBe("VALIDATION_ERROR");
    expect(typeof created.body.error).toBe("string"); // historical key of this endpoint
    expect(await prisma.user.count({ where: { email: "n@sv.cribspot.test" } })).toBe(0);

    const audit = await request(app).get("/api/audit").set("Authorization", admin).query({ take: "1".repeat(13) });
    expect(audit.status).toBe(400);
    expect(typeof audit.body.error).toBe("string");

    const blogs = await request(app).get("/api/blogs").query({ search: "s".repeat(201) });
    expect(blogs.status).toBe(400);
    const tags = await request(app).post("/api/blogs/x1/tags").set("Authorization", admin).send({ tagIds: Array.from({ length: 201 }, (_, i) => `t${i}`) });
    expect(tags.status).toBe(400);
    const agent = await request(app).get(`/api/agents/${"a".repeat(201)}`);
    expect(agent.status).toBe(400);
    expect(agent.body.message).toBe("id: must be 1 to 200 characters");
  });

  it("wrong types → 400; the router's 401 still comes first for a signed-out caller", async () => {
    const ban = await request(app).patch(`/api/admin/users/${renter.id}/ban`).set("Authorization", admin).send({ isBanned: "yes" });
    expect(ban.status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: renter.id } })).isBanned).toBe(false);
    const anon = await request(app).patch(`/api/admin/users/${renter.id}/ban`).send({ isBanned: "yes" });
    expect(anon.status).toBe(401);
  });

  it("what the existing screens send still works", async () => {
    // Notifications list, blog lists as the editor screens ask for them, and an admin ban with a reason.
    expect((await request(app).get("/api/notifications/mine").set("Authorization", renter.auth).query({ includeRead: "true" })).status).toBe(200);
    expect((await request(app).get("/api/blogs").set("Authorization", admin).query({ page: "1", perPage: "10", search: "", sort: "newest", status: "draft", includeUnpublished: "1" })).status).toBe(200);
    expect((await request(app).get("/api/blogs/comments").set("Authorization", admin).query({ status: "pending", perPage: "6", page: "1" })).status).toBe(200);
    expect((await request(app).get("/api/blogs/latest").query({ limit: "3" })).status).toBe(200);
    // Presence checks stay the handler's, with its own message.
    const tag = await request(app).post("/api/blogs/tags").set("Authorization", admin).send({});
    expect(tag.status).toBe(400);
    expect(tag.body.message).toBe("Tag name is required");
    const ok = await request(app).patch(`/api/users/${renter.id}`).set("Authorization", renter.auth).send({ name: "Renter Name", role: "SUPER_ADMIN" });
    expect(ok.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: renter.id } })).role).toBe("RENTER");
    // Last, because a ban ends the renter's sessions (T-031).
    const ban = await request(app).patch(`/api/admin/users/${renter.id}/ban`).set("Authorization", admin).send({ isBanned: true, reason: "Spam" });
    expect(ban.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: renter.id } })).isBanned).toBe(true);
  });
});
