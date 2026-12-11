// T-044 (D-34, R-M8 consent): double opt-in and unsubscribe for the newsletter and alerts;
// the weekly digest only reaches confirmed recipients, one email each with an unsubscribe link.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const sent: { to: unknown; subject: string; html: string; headers?: Record<string, string> }[] = [];
vi.mock("../src/utils/mailer", async (orig) => ({
  ...(await orig<typeof import("../src/utils/mailer")>()),
  sendMail: vi.fn(async (m: { to: unknown; subject: string; html: string; headers?: Record<string, string> }) => {
    sent.push(m);
  }),
}));

import { createApp } from "../src/app";
import { sendWeeklyDigest } from "../src/modules/consent/consent.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let ipSeq = 0;
const ip = () => `10.7.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`;
const tokenFrom = (html: string) => decodeURIComponent(/token=([^"&]+)/.exec(html)![1]);
const flush = () => new Promise((r) => setTimeout(r, 20));

beforeEach(async () => {
  await truncateAll();
  sent.length = 0;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("newsletter", () => {
  it("subscribe → confirmation email; same answer for every address state; confirm once; unsubscribe idempotent", async () => {
    const a = await request(app).post("/api/newsletter/subscribe").set("X-Forwarded-For", ip()).send({ email: "Reader@Example.com" });
    expect(a.status).toBe(200);
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("reader@example.com");
    const token = tokenFrom(sent[0].html);
    expect((await prisma.newsletterSubscriber.findFirstOrThrow()).status).toBe("PENDING");

    expect((await request(app).post("/api/newsletter/confirm").send({ token: "x".repeat(40) })).status).toBe(400);
    const c = await request(app).post("/api/newsletter/confirm").send({ token });
    expect(c.status).toBe(200);
    expect((await request(app).post("/api/newsletter/confirm").send({ token })).status).toBe(400); // single use
    const sub = await prisma.newsletterSubscriber.findFirstOrThrow();
    expect(sub.status).toBe("CONFIRMED");
    expect(sub.confirmTokenHash).toBeNull();

    // an already-confirmed address gets the same answer and no new email
    const again = await request(app).post("/api/newsletter/subscribe").set("X-Forwarded-For", ip()).send({ email: "reader@example.com" });
    expect(again.body).toEqual(a.body);
    await flush();
    expect(sent).toHaveLength(1);

    // one-click unsubscribe via query (RFC 8058), then idempotent via body
    expect((await request(app).post(`/api/newsletter/unsubscribe?token=${sub.unsubscribeToken}`)).status).toBe(200);
    expect((await request(app).post("/api/newsletter/unsubscribe").send({ token: sub.unsubscribeToken })).status).toBe(200);
    expect((await prisma.newsletterSubscriber.findFirstOrThrow()).status).toBe("UNSUBSCRIBED");
    expect((await request(app).post("/api/newsletter/unsubscribe").send({ token: "y".repeat(40) })).status).toBe(404);
    expect((await request(app).post("/api/newsletter/subscribe").set("X-Forwarded-For", ip()).send({ email: "not-an-email" })).status).toBe(400);
  });

  it("an expired confirmation link does not confirm", async () => {
    await request(app).post("/api/newsletter/subscribe").set("X-Forwarded-For", ip()).send({ email: "late@example.com" });
    await flush();
    await prisma.newsletterSubscriber.updateMany({ data: { confirmExpiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).post("/api/newsletter/confirm").send({ token: tokenFrom(sent[0].html) })).status).toBe(400);
  });
});

describe("alerts", () => {
  it("create is unconfirmed until the link is used; validation; stop works", async () => {
    const bad = await request(app).post("/api/alerts").set("X-Forwarded-For", ip()).send({ email: "a@example.com", minPrice: 50_000, maxPrice: 10 });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe("Minimum rent must be less than maximum rent."); // U-19
    expect((await request(app).post("/api/alerts").set("X-Forwarded-For", ip()).send({ email: "nope" })).body.message).toBe("Please enter a valid email address.");
    const r = await request(app).post("/api/alerts").set("X-Forwarded-For", ip()).send({ email: "a@example.com", location: "Kilimani", maxPrice: 40000 });
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body)).not.toMatch(/Token|token/);
    await flush();
    const alert = await prisma.alert.findFirstOrThrow();
    expect(alert.confirmedAt).toBeNull();
    expect((await request(app).post("/api/alerts/confirm").send({ token: tokenFrom(sent[0].html) })).status).toBe(200);
    expect((await prisma.alert.findFirstOrThrow()).confirmedAt).not.toBeNull();
    expect((await request(app).post("/api/alerts/unsubscribe").send({ token: alert.unsubscribeToken })).status).toBe(200);
    expect((await prisma.alert.findFirstOrThrow()).unsubscribedAt).not.toBeNull();
  });
});

describe("weekly digest", () => {
  it("reaches only confirmed recipients, one email each, with an unsubscribe link and header", async () => {
    const lister = await prisma.user.create({ data: { name: "L", email: "l@consent.cribspot.test", password: "x", role: "LISTER" } });
    await prisma.property.create({ data: { title: "Nice <b>flat</b>", location: "Kilimani", description: "D", listerId: lister.id, status: "PUBLISHED", publishedAt: new Date() } });
    await prisma.newsletterSubscriber.createMany({
      data: [
        { email: "yes@example.com", status: "CONFIRMED", unsubscribeToken: "u1".padEnd(40, "1") },
        { email: "pending@example.com", status: "PENDING", unsubscribeToken: "u2".padEnd(40, "2") },
        { email: "gone@example.com", status: "UNSUBSCRIBED", unsubscribeToken: "u3".padEnd(40, "3") },
      ],
    });
    await prisma.alert.createMany({
      data: [
        { email: "legacy@example.com", location: "Kilimani" }, // pre-T-044 row: no consent
        { email: "alert@example.com", confirmedAt: new Date(), unsubscribeToken: "a1".padEnd(40, "4") },
        { email: "yes@example.com", confirmedAt: new Date(), unsubscribeToken: "a2".padEnd(40, "5") }, // same address: one email
      ],
    });
    const r = await sendWeeklyDigest();
    expect(r).toEqual({ recipients: 2, failed: 0 });
    expect(sent.map((m) => m.to).sort()).toEqual(["alert@example.com", "yes@example.com"]);
    for (const m of sent) {
      expect(typeof m.to).toBe("string"); // never a shared recipient list
      expect(m.html).toContain("/subscriptions/unsubscribe?type=");
      expect(m.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      expect(m.html).not.toContain("<b>flat</b>"); // titles escaped
    }
  });
});

describe("W5 CF-2: newsletter interest tags", () => {
  it("records the for-sale interest on new, pending and confirmed addresses; unknown interests are refused", async () => {
    const sub = (body: object) => request(app).post("/api/newsletter/subscribe").set("X-Forwarded-For", `10.77.0.${Math.floor(Math.random() * 200)}`).send(body);
    expect((await sub({ email: "Sale@Example.com", interest: "for-sale" })).status).toBe(200);
    expect((await prisma.newsletterSubscriber.findUniqueOrThrow({ where: { email: "sale@example.com" } })).interests).toEqual(["for-sale"]);
    await sub({ email: "plain@example.com" });
    await prisma.newsletterSubscriber.update({ where: { email: "plain@example.com" }, data: { status: "CONFIRMED" } });
    expect((await sub({ email: "plain@example.com", interest: "for-sale" })).status).toBe(200);
    expect((await prisma.newsletterSubscriber.findUniqueOrThrow({ where: { email: "plain@example.com" } })).interests).toEqual(["for-sale"]);
    await sub({ email: "sale@example.com" }); // a later plain request keeps the tag
    expect((await prisma.newsletterSubscriber.findUniqueOrThrow({ where: { email: "sale@example.com" } })).interests).toEqual(["for-sale"]);
    expect((await sub({ email: "x@example.com", interest: "rent" })).status).toBe(400);
  });
});
