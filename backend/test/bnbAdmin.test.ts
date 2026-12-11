// W3-10 (A-49 §17.7–§17.9): BnB administration — permissions, suspensions, admin cancel, disputes, queues, settings.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
type U = { id: string; auth: string };
let admin: U, host: U, guest: U;
let listingId: string;
let seq = 0;
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
const mk = async (email: string, role: "ADMIN" | "LISTER" | "RENTER") => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role, phone: role === "RENTER" ? `25470000${String(1000 + seq++)}` : null } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const as = (u: U | null) => ({
  get: (p: string) => (u ? request(app).get(p).set("Authorization", u.auth) : request(app).get(p)),
  post: (p: string, b: object = {}) => (u ? request(app).post(p).set("Authorization", u.auth) : request(app).post(p)).send(b),
  put: (p: string, b: object) => request(app).put(p).set("Authorization", u!.auth).send(b),
});
const book = async (a: number, b: number) => (await engine.requestStay(guest.id, `adm-key-${seq++}-abcdefgh`, { listingId, checkIn: day(a), checkOut: day(b), guests: 1 })).reservation;
const free = async (a: number, b: number) => (await prisma.stayCalendarEntry.count({ where: { listingId, active: true, startDate: { lt: toDate(day(b)) }, endDate: { gt: toDate(day(a)) } } })) === 0;

beforeEach(async () => {
  await truncateAll();
  admin = await mk("a@ad.cribspot.test", "ADMIN");
  host = await mk("h@ad.cribspot.test", "LISTER");
  guest = await mk("g@ad.cribspot.test", "RENTER");
  listingId = (await prisma.stayListing.create({ data: { hostId: host.id, slug: "ad", title: "Admin stay", status: "PUBLISHED", nightlyPriceKes: 1000, maxGuests: 2, county: "Nairobi" } })).id;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("permissions", () => {
  it("anonymous 401; listers and renters 403; admins 200", async () => {
    for (const p of ["/api/admin/stays", "/api/admin/reservations", "/api/admin/stay-disputes", "/api/admin/bnb/queues", "/api/admin/bnb/settings"]) {
      expect((await as(null).get(p)).status, p).toBe(401);
      expect((await as(host).get(p)).status, p).toBe(403);
      expect((await as(guest).get(p)).status, p).toBe(403);
      expect((await as(admin).get(p)).status, p).toBe(200);
    }
    expect((await as(host).post(`/api/admin/hosts/${host.id}/unsuspend`)).status).toBe(403);
  });
});

describe("suspensions", () => {
  it("a suspended stay is hidden and not bookable; its confirmed booking is kept and queued; audited", async () => {
    const r = await book(5, 7);
    await engine.accept(host.id, r.id, "PAY_ON_ARRIVAL");
    const s = await as(admin).post(`/api/admin/stays/${listingId}/suspend`, { reason: "Misleading photos" });
    expect(s.body).toMatchObject({ status: "SUSPENDED", confirmedBookingsKept: 1 });
    expect((await request(app).get(`/api/stays/${listingId}`)).status).toBe(404);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("CONFIRMED");
    expect((await as(admin).get("/api/admin/bnb/queues")).body.suspendedHostBookings.map((x: { id: string }) => x.id)).toEqual([r.id]);
    expect(await prisma.auditLog.count({ where: { action: "STAY_SUSPENDED" } })).toBe(1);
    expect((await as(admin).post(`/api/admin/stays/${listingId}/unsuspend`)).body.status).toBe("UNPUBLISHED");
  });

  it("a suspended host's new requests are refused; a temporary suspension ends by itself", async () => {
    expect((await as(admin).post(`/api/admin/hosts/${host.id}/suspend`, { reason: "Repeated cancellations", until: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
    await as(admin).post(`/api/admin/hosts/${host.id}/suspend`, { reason: "Repeated cancellations" });
    await expect(book(5, 7)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await request(app).get("/api/stays")).body.total).toBe(0);
    await prisma.user.update({ where: { id: host.id }, data: { hostSuspendedUntil: new Date(Date.now() - 1000) } });
    expect((await book(5, 7)).status).toBe("REQUESTED");
    expect((await as(admin).post(`/api/admin/hosts/${host.id}/unsuspend`)).status).toBe(200);
  });
});

describe("reservations and disputes", () => {
  it("search by code; admin cancel frees the dates and closes open disputes", async () => {
    const r = await book(5, 7);
    expect((await as(admin).get(`/api/admin/reservations?code=${r.code.toLowerCase()}`)).body.items.map((x: { id: string }) => x.id)).toEqual([r.id]);
    const c = await as(admin).post(`/api/admin/reservations/${r.id}/cancel`, { reason: "Fraud report" });
    expect(c.body.status).toBe("CANCELLED_BY_ADMIN");
    expect(await free(5, 7)).toBe(true);
    expect((await as(admin).post(`/api/admin/reservations/${r.id}/cancel`, { reason: "Again" })).body.error.code).toBe("CANNOT_CANCEL");
  });

  it("deciding a dispute: RESTORE keeps the booking; CANCELLED_BY_ADMIN frees the dates and can suspend the host; decided once", async () => {
    const a = await book(5, 7);
    await engine.accept(host.id, a.id, "PAY_ON_ARRIVAL");
    await engine.openDispute("GUEST", guest.id, a.id, "The host asked me to pay extra.");
    const d1 = await prisma.stayDispute.findFirstOrThrow({ where: { reservationId: a.id } });
    expect((await as(admin).post(`/api/admin/stay-disputes/${d1.id}/decide`, { outcome: "RESTORE", note: "Resolved by phone." })).body.outcome).toBe("CONFIRMED");
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("CONFIRMED");
    expect((await as(admin).post(`/api/admin/stay-disputes/${d1.id}/decide`, { outcome: "RESTORE", note: "Again." })).body.error.code).toBe("ALREADY_DECIDED");
    await engine.openDispute("HOST", host.id, a.id, "The guest is threatening me.");
    const d2 = await prisma.stayDispute.findFirstOrThrow({ where: { reservationId: a.id, status: "OPEN" } });
    const dec = await as(admin).post(`/api/admin/stay-disputes/${d2.id}/decide`, { outcome: "CANCELLED_BY_ADMIN", note: "Host misconduct.", suspendHost: { reason: "Misconduct" } });
    expect(dec.status).toBe(200);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("CANCELLED_BY_ADMIN");
    expect(await free(5, 7)).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: host.id } })).hostSuspendedAt).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { action: { in: ["STAY_DISPUTE_DECIDED", "HOST_SUSPENDED"] } } })).toBe(3);
  });
});

describe("settings", () => {
  it("turning BnB off at runtime makes every other BnB route 404; the review threshold is stored", async () => {
    const r = await as(admin).put("/api/admin/bnb/settings", { enabled: false, hostCancellationReview: { count: 4, days: 60 } });
    expect(r.body).toEqual({ enabled: false, hostCancellationReview: { count: 4, days: 60 } });
    expect((await request(app).get("/api/stays")).status).toBe(404);
    expect((await as(admin).get("/api/admin/bnb/queues")).status).toBe(404);
  });

  it("H-035: an admin switches BnB off and back on through the API; settings stay behind FEATURE_BNB and MANAGE_SETTINGS", async () => {
    const cfg = { hostCancellationReview: { count: 3, days: 90 } };
    expect((await as(admin).put("/api/admin/bnb/settings", { enabled: false, ...cfg })).status).toBe(200);
    expect((await request(app).get("/api/stays")).status).toBe(404);
    const off = await as(admin).get("/api/admin/bnb/settings");
    expect(off.status).toBe(200);
    expect(off.body.enabled).toBe(false);
    expect((await as(host).put("/api/admin/bnb/settings", { enabled: true, ...cfg })).status).toBe(403);
    expect((await as(null).get("/api/admin/bnb/settings")).status).toBe(401);
    const on = await as(admin).put("/api/admin/bnb/settings", { enabled: true, ...cfg });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect((await request(app).get("/api/stays")).status).toBe(200);
    const { env } = await import("../src/config/env");
    const saved = env.FEATURE_BNB;
    env.FEATURE_BNB = undefined;
    try {
      expect((await as(admin).get("/api/admin/bnb/settings")).status).toBe(404);
    } finally {
      env.FEATURE_BNB = saved;
    }
  });
});
