// W5 CF-5: the messaging matrix, end to end at the API and socket level. For each allowed pair the other side
// receives the message live (an open socket) and the thread persists in order; pairs outside a listing,
// booking or support context are refused server-side; long threads page from the newest message back.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import http from "http";
import type { AddressInfo } from "net";
import request from "supertest";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import type { Role } from "@prisma/client";
import { createApp } from "../src/app";
import { initSocket } from "../src/socket/server";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const server = http.createServer(app);
let url: string;
const clients: ClientSocket[] = [];
let seq = 0;

beforeAll(async () => {
  initSocket(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  while (clients.length) clients.pop()?.disconnect();
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await prisma.$disconnect();
});
beforeEach(async () => {
  await truncateAll();
});

type U = { id: string; auth: string; token: string };
async function user(name: string, role: Role) {
  const u = await prisma.user.create({ data: { name, email: `${name}@mx.cribspot.test`, password: "x", role, phone: `2547${String(20000000 + seq++).slice(-8)}` } });
  const token = generateToken({ id: u.id, role });
  return { id: u.id, auth: `Bearer ${token}`, token };
}
async function live(u: U, events = ["msg:new", "msg:broadcast", "support:new"]) {
  const got: { event: string; payload: { conversationId?: string; ticketId?: string; message?: { content: string } } }[] = [];
  const s = connect(url, { auth: { token: u.token }, transports: ["websocket"], forceNew: true });
  clients.push(s);
  for (const e of events) s.on(e, (payload) => got.push({ event: e, payload }));
  await new Promise<void>((res, rej) => {
    s.on("connect", () => res());
    s.on("connect_error", rej);
  });
  return got;
}
const until = async (fn: () => boolean) => {
  for (let i = 0; i < 50 && !fn(); i++) await new Promise((r) => setTimeout(r, 40));
  expect(fn()).toBe(true);
};
const post = (u: U, p: string, b: object) => request(app).post(p).set("Authorization", u.auth).send(b);
const get = (u: U, p: string) => request(app).get(p).set("Authorization", u.auth);

/** A sends, B receives live; B replies, A receives live; both reload and see the thread in order. */
async function pair(a: U, b: U, threadId: string) {
  const gotA = await live(a);
  const gotB = await live(b);
  expect((await post(a, `/api/messages/threads/${threadId}/messages`, { content: "Hello from A" })).status).toBe(201);
  await until(() => gotB.some((g) => g.event === "msg:new" && g.payload.message?.content === "Hello from A"));
  expect((await get(b, "/api/messages/unread-count")).body.unread).toBeGreaterThan(0);
  expect((await post(b, `/api/messages/threads/${threadId}/messages`, { content: "Reply from B" })).status).toBe(201);
  await until(() => gotA.some((g) => g.event === "msg:new" && g.payload.message?.content === "Reply from B"));
  for (const u of [a, b]) {
    const t = (await get(u, `/api/messages/threads/${threadId}`)).body;
    const contents = t.messages.map((m: { content: string }) => m.content);
    expect(contents.slice(-2)).toEqual(["Hello from A", "Reply from B"]);
  }
}

describe("allowed pairs deliver live and persist in order", () => {
  it("guest ↔ host on the booking conversation", async () => {
    const host = await user("host", "LISTER");
    const guest = await user("guest", "RENTER");
    const stay = await prisma.stayListing.create({ data: { hostId: host.id, slug: "mx", title: "Matrix stay", status: "PUBLISHED", nightlyPriceKes: 1000, maxGuests: 2, county: "Nairobi" } });
    const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
    const { reservation } = await engine.requestStay(guest.id, "mx-key-abcdefghijklmn", { listingId: stay.id, checkIn: day(10), checkOut: day(12), guests: 1, message: "Hi, is parking available?" });
    const c = await prisma.conversation.findFirstOrThrow({ where: { reservationId: reservation.id } });
    const t = (await get(host, `/api/messages/threads/${c.id}`)).body;
    expect(t.reservation.code).toBe(reservation.code);
    await pair(guest, host, c.id);
  });

  it("customer ↔ lister on a rental enquiry", async () => {
    const lister = await user("lister", "LISTER");
    const customer = await user("cust", "RENTER");
    const p = await prisma.property.create({ data: { title: "Two-bed in Kilimani", location: "Kilimani", description: "d", listerId: lister.id, status: "PUBLISHED" } });
    const e = await post(customer, "/api/messages/threads", { propertyId: p.id, content: "Is it available?" });
    expect(e.status).toBe(201);
    expect((await get(lister, `/api/messages/threads/${e.body.conversationId}`)).body.property.title).toBe("Two-bed in Kilimani");
    await pair(customer, lister, e.body.conversationId);
  });

  it("staff ↔ user by email (and the user can write back to staff)", async () => {
    const admin = await user("admin", "ADMIN");
    const customer = await user("cust2", "RENTER");
    const s = await post(admin, "/api/messages/start-direct", { email: "cust2@mx.cribspot.test", subject: "Your account" });
    expect(s.status).toBe(201);
    await pair(admin, customer, s.body.id);
    expect((await post(customer, "/api/messages/start-direct", { email: "admin@mx.cribspot.test" })).status).toBe(201);
  });

  it("lister ↔ support: a ticket reply reaches the other side live", async () => {
    const lister = await user("lister3", "LISTER");
    const admin = await user("admin3", "ADMIN");
    const gotAdmin = await live(admin);
    const t = await request(app).post("/api/support/tickets").set("Authorization", lister.auth).field("subject", "Billing").field("message", "My package is missing.");
    expect(t.status).toBe(201);
    await until(() => gotAdmin.some((g) => g.event === "support:new" && g.payload.ticketId === t.body.id));
    const gotLister = await live(lister);
    expect((await request(app).post(`/api/support/tickets/${t.body.id}/messages`).set("Authorization", admin.auth).field("content", "We are on it.")).status).toBe(201);
    await until(() => gotLister.some((g) => g.event === "support:new" && g.payload.ticketId === t.body.id));
  });

  it("A-56: a customer and an agent open support tickets too; staff see the role and reply live", async () => {
    const admin = await user("admin7", "ADMIN");
    const gotAdmin = await live(admin);
    for (const role of ["RENTER", "AGENT"] as const) {
      const u = await user(`u7-${role}`, role);
      const t = await request(app).post("/api/support/tickets").set("Authorization", u.auth).field("subject", `Help ${role}`).field("message", "I need help with my account.");
      expect(t.status).toBe(201);
      await until(() => gotAdmin.some((g) => g.event === "support:new" && g.payload.ticketId === t.body.id));
      const gotU = await live(u);
      expect((await request(app).post(`/api/support/tickets/${t.body.id}/messages`).set("Authorization", admin.auth).field("content", "Happy to help.")).status).toBe(201);
      await until(() => gotU.some((g) => g.event === "support:new" && g.payload.ticketId === t.body.id));
    }
    const queue = (await get(admin, "/api/support/tickets")).body as { createdBy: { role: string } }[];
    expect(queue.map((t) => t.createdBy.role).sort()).toEqual(["AGENT", "RENTER"]);
  });

  it("admin announcement → only its recipients, live; recipients cannot reply", async () => {
    const admin = await user("admin4", "ADMIN");
    const customer = await user("cust4", "RENTER");
    const lister = await user("lister4", "LISTER");
    const gotC = await live(customer);
    const gotL = await live(lister);
    const b = await post(admin, "/api/messages/broadcast", { subject: "Maintenance", content: "Tonight 10 pm", audienceRole: "RENTER" });
    expect(b.status).toBeLessThan(300);
    await until(() => gotC.some((g) => g.event === "msg:broadcast"));
    expect(gotL.some((g) => g.event === "msg:broadcast")).toBe(false);
    const convId = gotC.find((g) => g.event === "msg:broadcast")!.payload.conversationId!;
    expect((await post(customer, `/api/messages/threads/${convId}/messages`, { content: "ok" })).status).toBe(403);
  });

  it("a message sent while the other side is offline arrives on the next load with the unread count", async () => {
    const lister = await user("lister5", "LISTER");
    const customer = await user("cust5", "RENTER");
    const p = await prisma.property.create({ data: { title: "Bedsitter", location: "Ruaka", description: "d", listerId: lister.id, status: "PUBLISHED" } });
    const e = await post(customer, "/api/messages/threads", { propertyId: p.id, content: "Offline hello" });
    expect((await get(lister, "/api/messages/unread-count")).body.unread).toBe(1);
    const threads = (await get(lister, "/api/messages/threads")).body;
    expect(threads[0]).toMatchObject({ id: e.body.conversationId, unread: 1 });
  });
});

describe("pairs outside a listing, booking or support context are refused", () => {
  it("customer → arbitrary lister, agent → customer: 403 MESSAGING_NOT_ALLOWED; an existing listing conversation is reopened", async () => {
    const lister = await user("lister6", "LISTER");
    const customer = await user("cust6", "RENTER");
    const agent = await user("agent6", "AGENT");
    const r1 = await post(customer, "/api/messages/start-direct", { email: "lister6@mx.cribspot.test" });
    expect(r1.status).toBe(403);
    expect(r1.body.code).toBe("MESSAGING_NOT_ALLOWED");
    expect((await post(agent, "/api/messages/start-direct", { email: "cust6@mx.cribspot.test" })).status).toBe(403);
    expect(await prisma.conversation.count()).toBe(0);
    const p = await prisma.property.create({ data: { title: "Flat", location: "Westlands", description: "d", listerId: lister.id, status: "PUBLISHED" } });
    const e = await post(customer, "/api/messages/threads", { propertyId: p.id, content: "Hello" });
    const again = await post(customer, "/api/messages/start-direct", { email: "lister6@mx.cribspot.test" });
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(e.body.conversationId);
    expect(await prisma.conversation.count()).toBe(1);
  });
});

describe("thread history pages from the newest message", () => {
  it("returns the newest 50 oldest-first with hasMore; before= loads the older ones", async () => {
    const a = await user("pa", "ADMIN");
    const b = await user("pb", "RENTER");
    const c = await prisma.conversation.create({ data: { type: "DIRECT", participants: { create: [{ userId: a.id }, { userId: b.id }] } } });
    const t0 = Date.now() - 1_000_000;
    await prisma.message.createMany({ data: Array.from({ length: 120 }, (_, i) => ({ conversationId: c.id, senderId: a.id, receiverId: b.id, content: `m${i}`, sentAt: new Date(t0 + i * 1000) })) });
    const first = (await get(b, `/api/messages/threads/${c.id}`)).body;
    expect(first.messages).toHaveLength(50);
    expect(first.messages[0].content).toBe("m70");
    expect(first.messages[49].content).toBe("m119");
    expect(first.hasMore).toBe(true);
    const older = (await get(b, `/api/messages/threads/${c.id}?before=${first.messages[0].id}&limit=100`)).body;
    expect(older.messages).toHaveLength(70);
    expect(older.messages[69].content).toBe("m69");
    expect(older.hasMore).toBe(false);
  });
});
