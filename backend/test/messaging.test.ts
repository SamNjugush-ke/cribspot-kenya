// T-046 (R-M7): banned users are blocked from messaging and comments; unread counts in one
// aggregate; announcements reach only their recipients under the event the web app listens for.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "http";
import type { AddressInfo } from "net";
import request from "supertest";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import type { Role } from "@prisma/client";
import { createApp } from "../src/app";
import { initSocket } from "../src/socket/server";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const server = http.createServer(app);
let url: string;
const clients: ClientSocket[] = [];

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

async function user(name: string, role: Role = "LISTER") {
  const u = await prisma.user.create({ data: { name, email: `${name}@msg.cribspot.test`, password: "x", role } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}`, token: generateToken({ id: u.id, role }) };
}

async function convo(a: string, b: string, lastReadA?: Date) {
  const c = await prisma.conversation.create({ data: { type: "DIRECT" } });
  await prisma.conversationParticipant.createMany({
    data: [
      { conversationId: c.id, userId: a, lastReadAt: lastReadA ?? null },
      { conversationId: c.id, userId: b },
    ],
  });
  return c.id;
}

async function msg(conversationId: string, from: string, to: string, sentAt: Date) {
  await prisma.message.create({ data: { conversationId, senderId: from, receiverId: to, content: "hi", sentAt } });
}

describe("banned users (R-M7)", () => {
  it("are refused on message and comment routes", async () => {
    const banned = await user("banned", "RENTER");
    await prisma.user.update({ where: { id: banned.id }, data: { isBanned: true } });
    const author = await user("ed", "EDITOR");
    const post = await prisma.blog.create({ data: { title: "T", slug: "t", authorId: author.id, published: true, publishedAt: new Date() } });
    expect((await request(app).get("/api/messages/threads").set("Authorization", banned.auth)).status).toBe(403);
    expect((await request(app).get("/api/messages/unread-count").set("Authorization", banned.auth)).status).toBe(403);
    expect((await request(app).post(`/api/blogs/${post.id}/comments`).set("Authorization", banned.auth).send({ content: "spam" })).status).toBe(403);
    expect((await request(app).post("/api/comments").set("Authorization", banned.auth).send({ blogId: post.id, content: "spam" })).status).toBe(403);
    expect(await prisma.blogComment.count()).toBe(0);
  });
});

describe("unread counts", () => {
  it("count only others' messages after lastReadAt, per thread and in total", async () => {
    const me = await user("me");
    const a = await user("a");
    const b = await user("b");
    const t0 = new Date(Date.now() - 60_000);
    const c1 = await convo(me.id, a.id, t0);
    const c2 = await convo(me.id, b.id);
    await msg(c1, a.id, me.id, new Date(t0.getTime() - 1000)); // already read
    await msg(c1, a.id, me.id, new Date(t0.getTime() + 1000));
    await msg(c1, me.id, a.id, new Date(t0.getTime() + 2000)); // my own
    await msg(c2, b.id, me.id, new Date());
    await msg(c2, b.id, me.id, new Date());
    const total = await request(app).get("/api/messages/unread-count").set("Authorization", me.auth);
    expect(total.body).toEqual({ unread: 3 });
    const threads = await request(app).get("/api/messages/threads").set("Authorization", me.auth);
    const byId = Object.fromEntries(threads.body.map((t: { id: string; unread: number }) => [t.id, t.unread]));
    expect(byId).toEqual({ [c1]: 1, [c2]: 2 });
  });
});

describe("announcements", () => {
  it("reach only the recipients, as msg:broadcast", async () => {
    const admin = await user("admin", "ADMIN");
    const renter = await user("renter", "RENTER");
    const lister = await user("lister", "LISTER");
    const got: Record<string, string[]> = { renter: [], lister: [] };
    for (const [name, u] of [["renter", renter], ["lister", lister]] as const) {
      const s = connect(url, { auth: { token: u.token }, transports: ["websocket"], reconnection: false, forceNew: true });
      clients.push(s);
      s.onAny((event) => got[name].push(event));
      await new Promise<void>((r) => s.on("connect", () => r()));
    }
    const r = await request(app).post("/api/messages/broadcast").set("Authorization", admin.auth).send({ subject: "Hello", content: "News", audienceRole: "RENTER" });
    expect(r.status).toBe(201);
    await new Promise((res) => setTimeout(res, 300));
    expect(got.renter).toEqual(["msg:broadcast"]);
    expect(got.lister).toEqual([]);
  });
});
