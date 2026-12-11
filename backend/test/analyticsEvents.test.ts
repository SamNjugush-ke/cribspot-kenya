// W7-5 (T-124): first-party funnel events — ids only, strict body (no personal data accepted), server events from
// the visitor's own actions, the admin funnel, and retention. Binding-proven: a loose body would store extra fields.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { purgeOldEvents } from "../src/modules/analytics/events";
import { invalidateRules } from "../src/modules/settings/platformRules";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const SID = "sess_abcdefghijklmnop";
const mk = async (email: string, role: "LISTER" | "RENTER" | "ADMIN") => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role, phone: role === "RENTER" ? "254700100001" : null } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const settle = () => new Promise((r) => setTimeout(r, 150)); // server events are fire-and-forget

beforeEach(async () => {
  await truncateAll();
  invalidateRules();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("browser events", () => {
  it("records the three browser events with ids only; refuses unknown names and any extra field", async () => {
    for (const name of ["hub_service_chosen", "search", "listing_viewed"]) {
      expect((await request(app).post("/api/events").send({ name, service: "BNB", sessionId: SID, ...(name === "listing_viewed" ? { subjectId: "stay_1" } : {}) })).status).toBe(204);
    }
    expect((await request(app).post("/api/events").send({ name: "payment_succeeded", service: "BNB", sessionId: SID })).status).toBe(400);
    expect((await request(app).post("/api/events").send({ name: "search", service: "BNB", sessionId: SID, email: "a@b.c" })).status).toBe(400);
    expect((await request(app).post("/api/events").send({ name: "search", service: "BNB", sessionId: "short" })).status).toBe(400);
    const rows = await prisma.analyticsEvent.findMany();
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(["createdAt", "id", "name", "service", "sessionId", "source", "subjectId", "userId"]);
    expect(JSON.stringify(rows)).not.toContain("a@b.c");
  });
});

describe("server events, funnel and retention", () => {
  it("an enquiry is recorded as a server event; the funnel counts steps for VIEW_ANALYTICS only", async () => {
    const lister = await mk("l@ev.cribspot.test", "LISTER");
    const renter = await mk("r@ev.cribspot.test", "RENTER");
    const admin = await mk("a@ev.cribspot.test", "ADMIN");
    const p = await prisma.property.create({ data: { title: "Ev flat", location: "Kilimani", description: "d", listerId: lister.id, status: "PUBLISHED" } });
    expect((await request(app).post("/api/messages/threads").set("Authorization", renter.auth).send({ propertyId: p.id, content: "Is it free?" })).status).toBe(201);
    await settle();
    expect(await prisma.analyticsEvent.findFirst({ where: { name: "enquiry_sent" } })).toMatchObject({ source: "SERVER", service: "RENTALS", userId: renter.id, subjectId: p.id, sessionId: null });
    await request(app).post("/api/events").send({ name: "search", service: "RENTALS", sessionId: SID });

    expect((await request(app).get("/api/admin/analytics/funnel?service=RENTALS").set("Authorization", renter.auth)).status).toBe(403);
    const f = await request(app).get("/api/admin/analytics/funnel?service=RENTALS").set("Authorization", admin.auth);
    expect(f.status).toBe(200);
    expect(f.body.steps.map((s: { name: string; count: number }) => [s.name, s.count])).toEqual([["hub_service_chosen", 0], ["search", 1], ["listing_viewed", 0], ["contact_revealed", 0], ["enquiry_sent", 1]]);
    expect((await request(app).get("/api/admin/analytics/funnel?service=X").set("Authorization", admin.auth)).status).toBe(400);
  });

  it("events older than analytics.eventRetentionDays are deleted", async () => {
    await prisma.analyticsEvent.createMany({ data: [{ name: "search", service: "BNB", createdAt: new Date(Date.now() - 200 * 86_400_000) }, { name: "search", service: "BNB" }] });
    expect(await purgeOldEvents()).toBe(1); // default 180 days
    const row = await prisma.systemSetting.create({ data: { brandName: "x", supportEmail: "s@x.co", config: { analytics: { eventRetentionDays: 1 } } } });
    invalidateRules();
    await prisma.analyticsEvent.create({ data: { name: "search", service: "BNB", createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    expect(await purgeOldEvents()).toBe(1);
    expect(await prisma.analyticsEvent.count()).toBe(1);
    await prisma.systemSetting.delete({ where: { id: row.id } });
    invalidateRules();
  });
});
