// T-052 (R-M8): alert administration works (was always 401), leaks no tokens, and "send" really sends.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const sent: { to: unknown; html: string; headers?: Record<string, string> }[] = [];
vi.mock("../src/utils/mailer", async (orig) => ({
  ...(await orig<typeof import("../src/utils/mailer")>()),
  sendMail: vi.fn(async (m: { to: unknown; html: string; headers?: Record<string, string> }) => {
    sent.push(m);
  }),
}));

import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let admin: string, renter: string;

beforeEach(async () => {
  await truncateAll();
  sent.length = 0;
  const a = await prisma.user.create({ data: { name: "A", email: "a@al.cribspot.test", password: "x", role: "ADMIN" } });
  const r = await prisma.user.create({ data: { name: "R", email: "r@al.cribspot.test", password: "x", role: "RENTER" } });
  admin = `Bearer ${generateToken({ id: a.id, role: "ADMIN" })}`;
  renter = `Bearer ${generateToken({ id: r.id, role: "RENTER" })}`;
  await prisma.alert.createMany({
    data: [
      { email: "one@example.com", location: "Kilimani", confirmedAt: new Date(), unsubscribeToken: "t1".padEnd(40, "1"), confirmTokenHash: null },
      { email: "ONE@example.com", location: "kilimani", confirmedAt: new Date(), unsubscribeToken: "t2".padEnd(40, "2") }, // same person
      { email: "two@example.com", location: "Kilimani", confirmedAt: new Date(), unsubscribeToken: "t3".padEnd(40, "3") },
      { email: "pending@example.com", location: "Kilimani", unsubscribeToken: "t4".padEnd(40, "4"), confirmTokenHash: "h".repeat(64) },
      { email: "gone@example.com", location: "Kilimani", confirmedAt: new Date(), unsubscribedAt: new Date(), unsubscribeToken: "t5".padEnd(40, "5") },
      { email: "else@example.com", location: "Karen", confirmedAt: new Date(), unsubscribeToken: "t6".padEnd(40, "6") },
    ],
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("alert administration", () => {
  it("anonymous 401, renter 403; admin sees statuses and no tokens", async () => {
    expect((await request(app).get("/api/alerts")).status).toBe(401);
    expect((await request(app).get("/api/alerts").set("Authorization", renter)).status).toBe(403);
    const r = await request(app).get("/api/alerts").set("Authorization", admin);
    expect(r.status).toBe(200);
    expect(r.headers["x-total-count"]).toBe("6");
    expect(JSON.stringify(r.body)).not.toMatch(/unsubscribeToken|confirmTokenHash/);
    expect(r.body.map((a: { status: string }) => a.status).sort()).toEqual(["CONFIRMED", "CONFIRMED", "CONFIRMED", "CONFIRMED", "PENDING", "UNSUBSCRIBED"]);
  });

  it("send emails each confirmed address of the location once, with an unsubscribe link, and is audited", async () => {
    expect((await request(app).post("/api/alerts/send").set("Authorization", renter).send({ location: "Kilimani", message: "Hi" })).status).toBe(403);
    expect((await request(app).post("/api/alerts/send").set("Authorization", admin).send({ location: "", message: "Hi" })).status).toBe(400);
    const r = await request(app).post("/api/alerts/send").set("Authorization", admin).send({ location: "KILIMANI", message: "New <b>flats</b> this week" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ recipients: 2, failed: 0 });
    expect(sent.map((m) => String(m.to).toLowerCase()).sort()).toEqual(["one@example.com", "two@example.com"]);
    for (const m of sent) {
      expect(m.html).toContain("/subscriptions/unsubscribe?type=alert");
      expect(m.html).not.toContain("<b>flats</b>");
      expect(m.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    }
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "ALERTS_SENT" } });
    expect(JSON.stringify(audit.metadata)).not.toContain("@");
    expect((await request(app).post("/api/alerts/send").set("Authorization", admin).send({ location: "Nowhere", message: "Hi" })).status).toBe(404);
  });
});
