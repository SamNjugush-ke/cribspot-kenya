// R-M25: a signed-in "Send message" on a listing reaches the lister.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import type { ListingStatus, Role } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let lister: { id: string; auth: string }, renter: { id: string; auth: string }, other: { id: string; auth: string };

async function user(name: string, role: Role) {
  const u = await prisma.user.create({ data: { name, email: `${name}@enq.cribspot.test`, password: await bcrypt.hash("x".repeat(12), 4), role } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
}
const listing = (status: ListingStatus = "PUBLISHED") =>
  prisma.property.create({ data: { title: "2BR Kilimani", location: "Kilimani", description: "d", listerId: lister.id, status } });
const enquire = (auth: string | null, body: unknown) => {
  const r = request(app).post("/api/messages/threads");
  return (auth ? r.set("Authorization", auth) : r).send(body as object);
};

beforeEach(async () => {
  await truncateAll();
  lister = await user("lister", "LISTER");
  renter = await user("renter", "RENTER");
  other = await user("other", "LISTER");
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/messages/threads", () => {
  it("creates the listing-linked conversation, the lister sees it, and a second enquiry reuses it", async () => {
    const p = await listing();
    const first = await enquire(renter.auth, { propertyId: p.id, content: "Is it available?", toUserId: other.id });
    expect(first.status).toBe(201);
    const convo = await prisma.conversation.findUniqueOrThrow({ where: { id: first.body.conversationId }, include: { participants: true } });
    expect(convo.propertyId).toBe(p.id);
    expect(convo.subject).toBe("2BR Kilimani");
    expect(convo.participants.map((x) => x.userId).sort()).toEqual([lister.id, renter.id].sort()); // toUserId ignored
    const msg = await prisma.message.findFirstOrThrow();
    expect(msg.receiverId).toBe(lister.id);

    const inbox = await request(app).get("/api/messages/threads").set("Authorization", lister.auth);
    expect(JSON.stringify(inbox.body)).toContain(first.body.conversationId);

    const second = await enquire(renter.auth, { propertyId: p.id, content: "Can I view on Saturday?" });
    expect(second.body.conversationId).toBe(first.body.conversationId);
    expect(await prisma.message.count({ where: { conversationId: first.body.conversationId } })).toBe(2);
  });

  it("refuses drafts, the lister's own listing, empty messages and anonymous callers", async () => {
    const d = await listing("DRAFT");
    expect((await enquire(renter.auth, { propertyId: d.id, content: "Hi" })).status).toBe(404);
    const p = await listing();
    expect((await enquire(lister.auth, { propertyId: p.id, content: "Hi" })).status).toBe(400);
    expect((await enquire(renter.auth, { propertyId: p.id, content: "   " })).status).toBe(400);
    expect((await enquire(null, { propertyId: p.id, content: "Hi" })).status).toBe(401);
    expect(await prisma.message.count()).toBe(0);
  });
});
