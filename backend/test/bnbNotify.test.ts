// W3-9 (A-49, §16.5): notifications through the outbox (no duplicates on retry) and the reservation conversation.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const sendMail = vi.fn<(opts: { to: string; subject: string; html: string }) => Promise<{ messageId: string }>>(async () => ({ messageId: "x" }));
vi.mock("../src/utils/mailer", () => ({ sendMail: (o: { to: string; subject: string; html: string }) => sendMail(o), verifySmtp: async () => undefined }));

import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { dispatchOutbox } from "../src/modules/stays/notify";
import { enqueue } from "../src/modules/stays/outbox";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let hostId: string, guestId: string, listingId: string;
let seq = 0;
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
const request_ = async (message?: string) => (await engine.requestStay(guestId, `notify-key-${seq++}-abcdefgh`, { listingId, checkIn: day(5), checkOut: day(7), guests: 1, message })).reservation;

beforeEach(async () => {
  await truncateAll();
  sendMail.mockReset();
  sendMail.mockImplementation(async () => ({ messageId: "x" }));
  hostId = (await prisma.user.create({ data: { name: "Host", email: "h@nt.cribspot.test", password: "x", role: "LISTER" } })).id;
  guestId = (await prisma.user.create({ data: { name: "Guest", email: "g@nt.cribspot.test", password: "x", role: "RENTER", phone: "254700000002" } })).id;
  listingId = (await prisma.stayListing.create({ data: { hostId, slug: "nt", title: "Notify stay", status: "PUBLISHED", nightlyPriceKes: 1000, maxGuests: 2 } })).id;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("reservation conversation", () => {
  it("a request opens a conversation between guest and host, linked to the stay and the reservation, with the guest's message", async () => {
    const r = await request_("Hello, can we check in at noon?");
    const c = await prisma.conversation.findFirstOrThrow({ where: { reservationId: r.id }, include: { participants: true, messages: true } });
    expect(c.stayListingId).toBe(listingId);
    expect(c.participants.map((p) => p.userId).sort()).toEqual([guestId, hostId].sort());
    expect(c.messages[0]).toMatchObject({ senderId: guestId, receiverId: hostId, content: "Hello, can we check in at noon?" });
    const threads = await request(app).get("/api/messages/threads").set("Authorization", `Bearer ${generateToken({ id: hostId, role: "LISTER" })}`);
    expect(JSON.stringify(threads.body)).toContain(c.id);
  });
});

describe("outbox", () => {
  it("every transition queues in-app and email notes; sending creates notifications and emails exactly once", async () => {
    const r = await request_();
    await engine.accept(hostId, r.id, "PAY_ON_ARRIVAL");
    const rows = await prisma.notificationOutbox.count();
    expect(rows).toBe(6); // requested: guest + host; confirmed: guest — each in-app + email
    expect(await dispatchOutbox()).toEqual({ sent: 6, failed: 0 });
    expect(await prisma.notification.count()).toBe(3);
    expect(sendMail).toHaveBeenCalledTimes(3);
    expect(await dispatchOutbox()).toEqual({ sent: 0, failed: 0 });
    expect(sendMail).toHaveBeenCalledTimes(3);
  });

  it("re-queuing the same event (a retried transition or job) adds nothing", async () => {
    await prisma.$transaction((tx) => enqueue(tx, [{ key: "res:x:expired", userId: guestId, title: "T", body: "B" }]));
    await prisma.$transaction((tx) => enqueue(tx, [{ key: "res:x:expired", userId: guestId, title: "T", body: "B" }]));
    expect(await prisma.notificationOutbox.count()).toBe(2);
  });

  it("parallel senders never send a row twice", async () => {
    await request_();
    await Promise.all([dispatchOutbox(), dispatchOutbox(), dispatchOutbox()]);
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(await prisma.notification.count()).toBe(2);
  });

  it("a failed email is retried next run, and given up after 5 attempts", async () => {
    await request_();
    sendMail.mockRejectedValue(Object.assign(new Error("smtp down"), { name: "SmtpError" }));
    expect((await dispatchOutbox()).failed).toBe(2);
    expect(await prisma.notificationOutbox.count({ where: { status: "PENDING", channel: "EMAIL" } })).toBe(2);
    for (let i = 0; i < 4; i++) await dispatchOutbox();
    expect(await prisma.notificationOutbox.count({ where: { status: "FAILED" } })).toBe(2);
    sendMail.mockImplementation(async () => ({ messageId: "x" }));
    expect((await dispatchOutbox()).sent).toBe(0);
  });
});
