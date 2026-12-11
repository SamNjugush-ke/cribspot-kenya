// W3-6 (A-49 §17.2, §17.5, §17.6): public stays — search with dates, privacy, quote, availability, host blocks.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { addDays, priceStay, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let host: { id: string; auth: string };
let other: { id: string; auth: string };
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));

async function stay(over: object = {}, hostId = host.id) {
  return prisma.stayListing.create({
    data: {
      hostId,
      slug: `s-${Math.random().toString(36).slice(2)}`,
      title: "Garden cottage",
      description: "A quiet garden cottage with a kitchenette and parking.",
      county: "Nairobi",
      area: "Karen",
      nightlyPriceKes: 5000,
      maxGuests: 3,
      status: "PUBLISHED",
      publishedAt: new Date(),
      exactLat: -1.3192,
      exactLng: 36.7073,
      approxLat: -1.322,
      approxLng: 36.709,
      estate: "Secret Estate",
      houseNumber: "12B",
      checkInDetails: "Key under the mat",
      charges: { create: [{ label: "Cleaning", kind: "FEE", amountKes: 1000 }, { label: "Welcome", kind: "DISCOUNT", amountKes: 500 }] },
      photos: { create: [{ url: "/uploads/stays/x/a.png" }] },
      ...over,
    },
  });
}

beforeEach(async () => {
  await truncateAll();
  const mk = async (email: string) => {
    const u = await prisma.user.create({ data: { name: email, email, password: "x", role: "LISTER" } });
    return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role: "LISTER" })}` };
  };
  host = await mk("h@sp.cribspot.test");
  other = await mk("o@sp.cribspot.test");
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("pricing", () => {
  it("total = nightly × nights + fees − discounts, never below 0", () => {
    expect(priceStay(5000, 3, [{ label: "C", kind: "FEE", amountKes: 1000 }, { label: "D", kind: "DISCOUNT", amountKes: 500 }]).totalKes).toBe(15500);
    expect(priceStay(100, 1, [{ label: "D", kind: "DISCOUNT", amountKes: 500 }]).totalKes).toBe(0);
  });
});

describe("public detail and privacy", () => {
  it("never returns the exact pin, address or check-in details; drafts and suspended hosts are invisible", async () => {
    const s = await stay();
    const r = await request(app).get(`/api/stays/${s.slug}`);
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.body);
    for (const secret of ["Secret Estate", "12B", "Key under the mat", "-1.3192", "36.7073"]) expect(text).not.toContain(secret);
    expect(r.body).not.toHaveProperty("exactLat");
    expect(r.body.approxLat).toBe(-1.322);
    const search = await request(app).get("/api/stays");
    expect(JSON.stringify(search.body)).not.toContain("Secret Estate");
    const draft = await stay({ status: "DRAFT" });
    expect((await request(app).get(`/api/stays/${draft.id}`)).status).toBe(404);
    await prisma.user.update({ where: { id: host.id }, data: { hostSuspendedAt: new Date() } });
    expect((await request(app).get(`/api/stays/${s.id}`)).status).toBe(404);
    expect((await request(app).get("/api/stays")).body.total).toBe(0);
    await prisma.user.update({ where: { id: host.id }, data: { hostSuspendedUntil: new Date(Date.now() - 1000) } });
    expect((await request(app).get(`/api/stays/${s.id}`)).status).toBe(200);
  });
});

describe("search", () => {
  it("dates exclude overlapping entries (half-open); cards show the total for the dates or one night; filters apply", async () => {
    const free = await stay({ title: "Free" });
    const busy = await stay({ title: "Busy" });
    await prisma.stayCalendarEntry.create({ data: { listingId: busy.id, startDate: toDate(day(10)), endDate: toDate(day(12)), kind: "HOST_BLOCK" } });
    const r = await request(app).get("/api/stays").query({ checkIn: day(11), checkOut: day(14), guests: 2 });
    expect(r.body.items.map((i: { title: string }) => i.title)).toEqual(["Free"]);
    expect(r.body.items[0].price).toEqual({ nights: 3, totalKes: 15500, nightlyPriceKes: 5000, forDates: true });
    const adjacent = await request(app).get("/api/stays").query({ checkIn: day(12), checkOut: day(13) });
    expect(adjacent.body.total).toBe(2);
    expect((await request(app).get("/api/stays")).body.items[0].price).toEqual({ nights: 1, totalKes: 5500, nightlyPriceKes: 5000, forDates: false });
    expect((await request(app).get("/api/stays").query({ guests: 4 })).body.total).toBe(0);
    expect((await request(app).get("/api/stays").query({ maxPrice: 4000 })).body.total).toBe(0);
    expect((await request(app).get("/api/stays").query({ checkIn: day(-1), checkOut: day(1) })).body.error.code).toBe("INVALID_DATES");
    expect((await request(app).get("/api/stays").query({ unknown: "x" })).status).toBe(400);
    expect(free.id).toBeTruthy();
  });

  it("a host with an overdue payment confirmation is shown but not taking bookings (§17.5)", async () => {
    const s = await stay();
    const guest = await prisma.user.create({ data: { name: "G", email: "g@sp.cribspot.test", password: "x", role: "RENTER" } });
    await prisma.reservation.create({
      data: {
        code: "CS-OVERDU", listingId: s.id, guestId: guest.id, hostId: host.id, checkIn: toDate(day(20)), checkOut: toDate(day(22)), nights: 2, guests: 1,
        status: "PAYMENT_SUBMITTED", nightlyPriceKes: 5000, subtotalKes: 10000, feesKes: 0, discountsKes: 0, totalKes: 10000, cancellationPolicy: "MODERATE",
        checkInTime: "10:00", checkOutTime: "10:00", hostConfirmDueAt: new Date(Date.now() - 60_000), idempotencyKey: "k1",
      },
    });
    expect((await request(app).get("/api/stays")).body.items[0].takingBookings).toBe(false);
    const q = await request(app).get(`/api/stays/${s.id}/quote`).query({ checkIn: day(3), checkOut: day(5), guests: 1 });
    expect(q.body.available).toBe(false);
    expect(q.body.problems).toContain("Not taking bookings right now.");
  });
});

describe("quote and availability", () => {
  it("prices on the server and reports problems; availability lists blocked ranges only", async () => {
    const s = await stay({ minNights: 2 });
    const ok = await request(app).get(`/api/stays/${s.id}/quote`).query({ checkIn: day(5), checkOut: day(8), guests: 2 });
    expect(ok.body).toMatchObject({ nights: 3, subtotalKes: 15000, feesKes: 1000, discountsKes: 500, totalKes: 15500, available: true, problems: [] });
    const short = await request(app).get(`/api/stays/${s.id}/quote`).query({ checkIn: day(5), checkOut: day(6), guests: 5 });
    expect(short.body.available).toBe(false);
    expect(short.body.problems).toHaveLength(2);
    await prisma.stayCalendarEntry.create({ data: { listingId: s.id, startDate: toDate(day(30)), endDate: toDate(day(33)), kind: "HOST_BLOCK", note: "family visit" } });
    const a = await request(app).get(`/api/stays/${s.id}/availability`);
    expect(a.body.blocked).toEqual([{ start: day(30), end: day(33) }]);
    expect(JSON.stringify(a.body)).not.toContain("family");
  });
});

describe("host blocks", () => {
  it("block, overlap 409, unblock; other hosts 404", async () => {
    const s = await stay();
    const b = await request(app).post(`/api/host/stays/${s.id}/blocks`).set("Authorization", host.auth).send({ startDate: day(3), endDate: day(6) });
    expect(b.status).toBe(201);
    const clash = await request(app).post(`/api/host/stays/${s.id}/blocks`).set("Authorization", host.auth).send({ startDate: day(5), endDate: day(7) });
    expect(clash.body.error.code).toBe("DATES_UNAVAILABLE");
    expect((await request(app).post(`/api/host/stays/${s.id}/blocks`).set("Authorization", other.auth).send({ startDate: day(9), endDate: day(10) })).status).toBe(404);
    expect((await request(app).delete(`/api/host/stays/${s.id}/blocks/${b.body.id}`).set("Authorization", host.auth)).status).toBe(200);
    expect((await request(app).post(`/api/host/stays/${s.id}/blocks`).set("Authorization", host.auth).send({ startDate: day(5), endDate: day(7) })).status).toBe(201);
  });
});
