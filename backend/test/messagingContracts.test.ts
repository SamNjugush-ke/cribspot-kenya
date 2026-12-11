// T-039d (R-H10): messages, support, favourites and contact contracts.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { generateOpenApiDocument } from "../src/lib/openapi/document";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let a: { id: string; auth: string }, b: { id: string; auth: string }, admin: { id: string; auth: string };
let ipSeq = 0;
const ip = () => `10.5.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`;

async function user(name: string, role: "LISTER" | "RENTER" | "ADMIN") {
  const u = await prisma.user.create({ data: { name, email: `${name}@mc.cribspot.test`, password: await bcrypt.hash("x".repeat(12), 4), role } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
}

beforeEach(async () => {
  await truncateAll();
  a = await user("a", "RENTER");
  b = await user("b", "LISTER");
  admin = await user("admin", "ADMIN");
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("messages", () => {
  it("a 5,001-character message → 400 with a plain message and nothing stored; a normal one → 201", async () => {
    const convo = await prisma.conversation.create({ data: { type: "DIRECT", participants: { create: [{ userId: a.id }, { userId: b.id }] } } });
    const long = await request(app).post(`/api/messages/threads/${convo.id}/messages`).set("Authorization", a.auth).send({ content: "x".repeat(5001) });
    expect(long.status).toBe(400);
    expect(long.body).toMatchObject({ message: "Messages can be up to 5,000 characters.", code: "VALIDATION_ERROR" });
    expect(await prisma.message.count()).toBe(0);
    expect((await request(app).post(`/api/messages/threads/${convo.id}/messages`).set("Authorization", a.auth).send({ content: "Hello" })).status).toBe(201);
  });

  it("start-direct and broadcast bodies are bounded", async () => {
    expect((await request(app).post("/api/messages/start-direct").set("Authorization", a.auth).send({ email: "b@mc.cribspot.test", subject: "s".repeat(201) })).status).toBe(400);
    expect((await request(app).post("/api/messages/broadcast").set("Authorization", admin.auth).send({ content: "Hi", audienceRole: "EVERYONE" })).status).toBe(400);
    expect(await prisma.conversation.count()).toBe(0);
  });
});

describe("support and contact", () => {
  it("a support reply over 10,000 characters → 400; a contact message over 10,000 → 400", async () => {
    const t = await prisma.supportTicket.create({ data: { ticketNumber: "T-0001", createdById: b.id, subject: "S", category: "General" } });
    const r = await request(app).post(`/api/support/tickets/${t.id}/messages`).set("Authorization", b.auth).field("content", "x".repeat(10_001));
    expect(r.status).toBe(400);
    const c = await request(app)
      .post("/api/contact")
      .set("X-Forwarded-For", ip())
      .send({ name: "N", email: "n@example.com", category: "general", subject: "S", message: "x".repeat(10_001) });
    expect(c.status).toBe(400);
    expect(c.body.code).toBe("VALIDATION_ERROR");
  });
});

describe("documentation", () => {
  it("every message, support, favourite and contact route is documented", () => {
    const doc = generateOpenApiDocument() as { paths: Record<string, Record<string, unknown>> };
    for (const [p, m] of [
      ["/api/messages/threads", "get"], ["/api/messages/threads/{id}", "get"], ["/api/messages/threads/{id}/messages", "post"],
      ["/api/messages/threads/{id}/read", "post"], ["/api/messages/unread-count", "get"], ["/api/messages/start-direct", "post"],
      ["/api/messages/validate-recipient", "get"], ["/api/messages/validate-recipient-email", "get"], ["/api/messages/broadcast", "post"],
      ["/api/support/tickets", "post"], ["/api/support/tickets", "get"], ["/api/support/tickets/{id}", "get"],
      ["/api/support/tickets/{id}/messages", "post"], ["/api/support/tickets/{id}/status", "patch"],
      ["/api/favorites/{propertyId}", "post"], ["/api/favorites/{propertyId}", "delete"], ["/api/favorites/{propertyId}/toggle", "post"], ["/api/favorites/me", "get"],
      ["/api/contact", "post"], ["/api/contact/validate-email", "post"],
    ]) {
      expect(doc.paths[p]?.[m], `${m} ${p}`).toBeDefined();
    }
  });
});
