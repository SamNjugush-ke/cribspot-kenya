// T-023 (R-C4, R-M18): Socket.IO authentication and conversation isolation.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "http";
import type { AddressInfo } from "net";
import request from "supertest";
import bcrypt from "bcryptjs";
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

async function user(name: string, opts: { role?: Role; isBanned?: boolean } = {}) {
  const u = await prisma.user.create({
    data: {
      name,
      email: `${name}@sock.cribspot.test`,
      password: await bcrypt.hash("x".repeat(12), 4),
      role: opts.role ?? "LISTER",
      isBanned: opts.isBanned ?? false,
    },
  });
  return { id: u.id, token: generateToken({ id: u.id, role: u.role }) };
}

/** Resolves "connected" or the connect_error message. */
function open(auth?: Record<string, unknown>): Promise<{ socket: ClientSocket; result: string }> {
  return new Promise((resolve) => {
    const socket = connect(url, { auth, transports: ["websocket"], reconnection: false, forceNew: true });
    clients.push(socket);
    socket.on("connect", () => resolve({ socket, result: "connected" }));
    socket.on("connect_error", (err) => resolve({ socket, result: err.message }));
  });
}

function received(socket: ClientSocket, event: string, ms = 600): Promise<unknown[]> {
  const got: unknown[] = [];
  socket.on(event, (p) => got.push(p));
  return new Promise((r) => setTimeout(() => r(got), ms));
}

describe("handshake authentication", () => {
  it("rejects a connection without a token", async () => {
    expect((await open()).result).toBe("UNAUTHORIZED");
  });

  it("rejects an invalid or forged token", async () => {
    expect((await open({ token: "not-a-jwt" })).result).toBe("UNAUTHORIZED");
  });

  it("rejects a banned user", async () => {
    const banned = await user("banned", { isBanned: true });
    expect((await open({ token: banned.token })).result).toBe("UNAUTHORIZED");
  });

  it("rejects a revoked token (T-031: tokenVersion bumped)", async () => {
    const a = await user("alice");
    await prisma.user.update({ where: { id: a.id }, data: { tokenVersion: { increment: 1 } } });
    expect((await open({ token: a.token })).result).toBe("UNAUTHORIZED");
  });

  it("accepts a valid token", async () => {
    const a = await user("alice");
    expect((await open({ token: a.token })).result).toBe("connected");
  });
});

describe("conversation isolation", () => {
  it("user A never receives B's conversation events, even when claiming B's id", async () => {
    const a = await user("alice");
    const b = await user("bob");
    const c = await user("carol");
    const convo = await prisma.conversation.create({
      data: { type: "DIRECT", participants: { create: [{ userId: b.id }, { userId: c.id }] } },
    });

    const sa = (await open({ token: a.token })).socket;
    const sb = (await open({ token: b.token })).socket;
    sa.emit("auth:hello", { userId: b.id }); // the old client-asserted join: must be ignored

    const aGot = received(sa, "msg:new");
    const bGot = received(sb, "msg:new");
    const res = await request(app)
      .post(`/api/messages/threads/${convo.id}/messages`)
      .set("Authorization", `Bearer ${c.token}`)
      .send({ content: "private hello" });
    expect(res.status).toBe(201);

    expect(await bGot).toHaveLength(1);
    expect(await aGot).toHaveLength(0);
  });

  it("delivers to a conversation created after the participant connected", async () => {
    const b = await user("bob");
    const c = await user("carol");
    const sb = (await open({ token: b.token })).socket;
    const convo = await prisma.conversation.create({
      data: { type: "DIRECT", participants: { create: [{ userId: b.id }, { userId: c.id }] } },
    });
    const bGot = received(sb, "msg:new");
    await request(app).post(`/api/messages/threads/${convo.id}/messages`).set("Authorization", `Bearer ${c.token}`).send({ content: "hi" });
    expect(await bGot).toHaveLength(1);
  });
});

describe("unread count (R-M18)", () => {
  it("GET /api/messages/unread-count returns 200 (the URL the client now calls)", async () => {
    const a = await user("alice");
    const res = await request(app).get("/api/messages/unread-count").set("Authorization", `Bearer ${a.token}`);
    expect(res.status).toBe(200);
    expect(typeof res.body.unread).toBe("number");
  });
});
