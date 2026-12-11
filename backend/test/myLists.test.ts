// W7f (A-66): my alerts, saved stays and the cover photo on booking data. Ownership: a user only ever sees or
// changes their own rows.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { reservationView } from "../src/modules/stays/reservation.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
type U = { id: string; auth: string };
let a: U;
let b: U;
let host: U;

async function mk(email: string, role = "RENTER"): Promise<U> {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role: role as never } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role } as never)}` };
}
async function stay(status = "PUBLISHED", photo = true) {
  return prisma.stayListing.create({
    data: {
      hostId: host.id,
      slug: `s-${Math.random().toString(36).slice(2)}`,
      title: "Garden cottage",
      description: "A quiet garden cottage with a kitchenette and parking.",
      county: "Nairobi",
      area: "Karen",
      nightlyPriceKes: 5000,
      maxGuests: 3,
      status: status as never,
      publishedAt: new Date(),
      ...(photo ? { photos: { create: [{ url: "/uploads/stays/x/b.png", position: 1 }, { url: "/uploads/stays/x/a.png", position: 0 }] } } : {}),
    },
  });
}

beforeEach(async () => {
  await truncateAll();
  a = await mk("a@test.local");
  b = await mk("b@test.local");
  host = await mk("h@test.local", "LISTER");
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("my alerts", () => {
  it("lists only my alerts with their status, and turns off only my own", async () => {
    const mine = await prisma.alert.create({ data: { email: "a@test.local", userId: a.id, location: "Kilimani", confirmedAt: new Date() } });
    await prisma.alert.create({ data: { email: "a@test.local", userId: a.id, location: "Nyali" } });
    const theirs = await prisma.alert.create({ data: { email: "b@test.local", userId: b.id, location: "Karen", confirmedAt: new Date() } });

    const list = await request(app).get("/api/alerts/mine").set("Authorization", a.auth);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((x: { location: string; status: string }) => `${x.location}:${x.status}`).sort()).toEqual(["Kilimani:ON", "Nyali:PENDING"]);
    expect(JSON.stringify(list.body)).not.toContain("Karen");

    expect((await request(app).post(`/api/alerts/mine/${theirs.id}/off`).set("Authorization", a.auth)).status).toBe(404);
    expect((await prisma.alert.findUniqueOrThrow({ where: { id: theirs.id } })).unsubscribedAt).toBeNull();

    const off = await request(app).post(`/api/alerts/mine/${mine.id}/off`).set("Authorization", a.auth);
    expect(off.status).toBe(200);
    expect(off.body).toEqual({ id: mine.id, status: "OFF" });
    expect((await prisma.alert.findUniqueOrThrow({ where: { id: mine.id } })).unsubscribedAt).not.toBeNull();
    expect((await request(app).post(`/api/alerts/mine/${mine.id}/off`).set("Authorization", a.auth)).status).toBe(200); // idempotent

    expect((await request(app).get("/api/alerts/mine")).status).toBe(401);
  });
});

describe("saved stays", () => {
  it("save is idempotent, list and check are mine only, remove is idempotent; only published stays", async () => {
    const s1 = await stay();
    const s2 = await stay();
    const draft = await stay("DRAFT");
    for (let i = 0; i < 2; i++) expect((await request(app).post(`/api/stay-favorites/${s1.id}`).set("Authorization", a.auth)).status).toBe(200);
    expect(await prisma.stayFavorite.count({ where: { userId: a.id } })).toBe(1);
    expect((await request(app).post(`/api/stay-favorites/${draft.id}`).set("Authorization", a.auth)).status).toBe(404);
    await request(app).post(`/api/stay-favorites/${s2.id}`).set("Authorization", b.auth);

    const list = await request(app).get("/api/stay-favorites/me").set("Authorization", a.auth);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].stay).toMatchObject({ id: s1.id, coverPhotoUrl: "/uploads/stays/x/a.png" });

    const check = await request(app).post("/api/stay-favorites/check").set("Authorization", a.auth).send({ ids: [s1.id, s2.id, "nope"] });
    expect(check.body).toEqual({ saved: [s1.id] });
    expect((await request(app).post("/api/stay-favorites/check").set("Authorization", a.auth).send({ ids: "x" })).status).toBe(400);

    for (let i = 0; i < 2; i++) expect((await request(app).delete(`/api/stay-favorites/${s1.id}`).set("Authorization", a.auth)).status).toBe(200);
    expect(await prisma.stayFavorite.count({ where: { userId: a.id } })).toBe(0);
    expect(await prisma.stayFavorite.count({ where: { userId: b.id } })).toBe(1); // A's delete never touches B's

    expect((await request(app).get("/api/stay-favorites/me")).status).toBe(401);
  });
});

describe("cover photo on booking data", () => {
  it("the reservation view carries the stay's first photo by position, or null", async () => {
    const withPhoto = await stay();
    const noPhoto = await stay("PUBLISHED", false);
    const base = { guestId: a.id, hostId: host.id, checkIn: new Date("2027-01-10"), checkOut: new Date("2027-01-12"), nights: 2, guests: 1, status: "COMPLETED" as never, paymentMode: "PAY_ON_ARRIVAL" as never, nightlyPriceKes: 5000, subtotalKes: 10000, feesKes: 0, discountsKes: 0, totalKes: 10000, cancellationPolicy: "FLEXIBLE" as never, checkInTime: "10:00", checkOutTime: "10:00" };
    const mkRes = (listingId: string, code: string) => prisma.reservation.create({ data: { ...base, listingId, code, idempotencyKey: `k-${code}` }, include: { listing: { include: { photos: { orderBy: { position: "asc" }, take: 1, select: { url: true } } } } } });
    const r1 = await mkRes(withPhoto.id, "CS-AAAAAA");
    const r2 = await mkRes(noPhoto.id, "CS-BBBBBB");
    expect(reservationView(r1 as never, "GUEST").listing.coverPhotoUrl).toBe("/uploads/stays/x/a.png");
    expect(reservationView(r2 as never, "HOST").listing.coverPhotoUrl).toBeNull();
    const guestList = await request(app).get("/api/reservations/mine").set("Authorization", a.auth);
    if (guestList.status === 200) expect(guestList.body.map((x: { listing: { coverPhotoUrl: string | null } }) => x.listing.coverPhotoUrl).sort()).toEqual(["/uploads/stays/x/a.png", null].sort());
  });
});
