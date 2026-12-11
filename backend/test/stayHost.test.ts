// W3-4 (A-49 §17.2): host stay listings — ownership, publish rules, BnB allowances, location privacy, photos.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { PlanScope } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { distanceMetres, parseMapLink } from "../src/modules/stays/geo";
import { expirePackages } from "../src/modules/allowances/expiry.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
let host: { id: string; auth: string };
let other: { id: string; auth: string };
let renter: string;
let ipSeq = 0;
const ip = () => `10.70.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`;
const as = (auth: string) => ({
  get: (u: string) => request(app).get(u).set("Authorization", auth).set("X-Forwarded-For", ip()),
  post: (u: string, b?: object) => request(app).post(u).set("Authorization", auth).set("X-Forwarded-For", ip()).send(b ?? {}),
  patch: (u: string, b: object) => request(app).patch(u).set("Authorization", auth).set("X-Forwarded-For", ip()).send(b),
  del: (u: string) => request(app).delete(u).set("Authorization", auth).set("X-Forwarded-For", ip()),
});
const user = async (email: string, role: "LISTER" | "RENTER") => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role, phone: `2547${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}` } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const pkg = async (userId: string, scope: PlanScope, stayListings: number, stayFeatured = 0, days = 30) => {
  const plan = await prisma.subscriptionPlan.create({ data: { name: `P${Math.random()}`, price: 1, durationInDays: 30, totalListings: scope === "BNB" ? 0 : 1, featuredListings: 0, scope, stayListings, stayFeatured } });
  return prisma.subscription.create({
    data: { userId, planId: plan.id, expiresAt: new Date(Date.now() + days * 86_400_000), remainingListings: scope === "BNB" ? 0 : 1, remainingFeatured: 0, remainingStayListings: stayListings, remainingStayFeatured: stayFeatured },
  });
};
const good = {
  title: "Garden cottage in Karen",
  description: "A quiet garden cottage with a kitchenette, fast Wi-Fi and parking.",
  county: "Nairobi",
  area: "Karen",
  nightlyPriceKes: 6500,
  maxGuests: 3,
  charges: [{ label: "Cleaning fee", kind: "FEE", amountKes: 1000 }],
  amenities: ["Pets allowed"],
};
const create = async (body: object = good) => {
  const r = await as(host.auth).post("/api/host/stays", body);
  expect(r.status).toBe(201);
  return r.body;
};
const photo = (id: string) => request(app).post(`/api/host/stays/${id}/photos`).set("Authorization", host.auth).attach("file", PNG, "p.png");

beforeEach(async () => {
  await truncateAll();
  host = await user("host@st.cribspot.test", "LISTER");
  other = await user("other@st.cribspot.test", "LISTER");
  renter = (await user("r@st.cribspot.test", "RENTER")).auth;
  await prisma.amenity.create({ data: { name: "Pets allowed", scope: "STAY" } });
  await prisma.amenity.create({ data: { name: "Borehole", scope: "RENTAL" } });
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("access and validation", () => {
  it("anonymous 401, renters 403, other hosts 404", async () => {
    expect((await request(app).get("/api/host/stays")).status).toBe(401);
    expect((await as(renter).get("/api/host/stays")).status).toBe(403);
    const s = await create();
    expect((await as(other.auth).get(`/api/host/stays/${s.id}`)).status).toBe(404);
    expect((await as(other.auth).patch(`/api/host/stays/${s.id}`, { title: "Mine now" })).status).toBe(404);
    expect((await as(other.auth).post(`/api/host/stays/${s.id}/publish`)).status).toBe(404);
  });

  it("unknown fields, forbidden fields and rental-only amenities are refused", async () => {
    expect((await as(host.auth).post("/api/host/stays", { ...good, hostId: other.id })).body.error.code).toBe("VALIDATION_ERROR");
    expect((await as(host.auth).post("/api/host/stays", { ...good, status: "PUBLISHED" })).status).toBe(400);
    expect((await as(host.auth).post("/api/host/stays", { ...good, amenities: ["Borehole"] })).body.error.code).toBe("UNKNOWN_AMENITY");
    expect((await as(host.auth).post("/api/host/stays", { ...good, nightlyPriceKes: 1.5 })).status).toBe(400);
    expect(await prisma.stayListing.count()).toBe(0);
  });
});

describe("location privacy", () => {
  it("a pasted map link gives the exact pin; the public point is 300–500 m away", async () => {
    expect(parseMapLink("https://www.google.com/maps/place/X/@-1.3192,36.7073,17z")).toEqual({ lat: -1.3192, lng: 36.7073 });
    expect(parseMapLink("https://maps.google.com/?q=-1.29,36.82")).toEqual({ lat: -1.29, lng: 36.82 });
    expect(parseMapLink("https://www.google.com/maps/place/Y/data=!3d-1.2833!4d36.8167")).toEqual({ lat: -1.2833, lng: 36.8167 });
    expect(parseMapLink("https://maps.app.goo.gl/AbCdEf")).toBeNull();
    const s = await create({ ...good, mapLink: "https://www.google.com/maps/place/X/@-1.3192,36.7073,17z", estate: "Karen Estate", houseNumber: "12" });
    expect(s.exactLat).toBe(-1.3192);
    const d = distanceMetres({ lat: s.exactLat, lng: s.exactLng }, { lat: s.approxLat, lng: s.approxLng });
    expect(d).toBeGreaterThanOrEqual(290);
    expect(d).toBeLessThanOrEqual(510);
    const again = await as(host.auth).patch(`/api/host/stays/${s.id}`, { title: "Renamed" });
    expect(again.body.approxLat).toBe(s.approxLat); // deterministic
    const short = await create({ ...good, mapLink: "https://maps.app.goo.gl/AbCdEf" });
    expect(short.exactLat).toBeNull();
    expect(short.mapLink).toBe("https://maps.app.goo.gl/AbCdEf");
  });
});

describe("publishing with BnB allowances (§16.6 STAY_* kinds)", () => {
  it("rules first; rental packages never publish a stay; a BnB package does; unpublish never returns the allowance", async () => {
    const s = await create({ ...good, description: "Too short." });
    const rules = await as(host.auth).post(`/api/host/stays/${s.id}/publish`);
    expect(rules.status).toBe(400);
    expect(rules.body.error.code).toBe("STAY_QUALITY");
    expect(rules.body.error.details.map((p: { code: string }) => p.code).sort()).toEqual(["DESCRIPTION_TOO_SHORT", "PHOTO_REQUIRED"]);
    await as(host.auth).patch(`/api/host/stays/${s.id}`, { description: good.description });
    expect((await photo(s.id)).status).toBe(201);
    // A rental package that (wrongly) carries a stay remainder: only the package-type filter stops it (Q-2).
    await pkg(host.id, "RENTAL", 1);
    const none = await as(host.auth).post(`/api/host/stays/${s.id}/publish`);
    expect(none.status).toBe(409);
    expect(none.body.error.code).toBe("INSUFFICIENT_STAY_LISTING_ALLOWANCE");
    const bnb = await pkg(host.id, "BNB", 2);
    const ok = await as(host.auth).post(`/api/host/stays/${s.id}/publish`);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("PUBLISHED");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: bnb.id } })).remainingStayListings).toBe(1);
    expect(await prisma.allowanceAllocation.count({ where: { stayListingId: s.id, releasedAt: null } })).toBe(1);
    expect((await as(host.auth).post(`/api/host/stays/${s.id}/unpublish`)).body.status).toBe("UNPUBLISHED");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: bnb.id } })).remainingStayListings).toBe(1);
    await as(host.auth).post(`/api/host/stays/${s.id}/publish`);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: bnb.id } })).remainingStayListings).toBe(0);
  });

  it("parallel publishes of two stays on the last BnB allowance → exactly one", async () => {
    const [a, b] = [await create(), await create()];
    await photo(a.id);
    await photo(b.id);
    await pkg(host.id, "MIXED", 1);
    const r = await Promise.all([as(host.auth).post(`/api/host/stays/${a.id}/publish`), as(host.auth).post(`/api/host/stays/${b.id}/publish`)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
  });

  it("featuring needs a featured allowance; a live edit must keep the rules; the last photo stays", async () => {
    const s = await create();
    const p = await photo(s.id);
    await pkg(host.id, "BNB", 1, 0);
    await as(host.auth).post(`/api/host/stays/${s.id}/publish`);
    expect((await as(host.auth).post(`/api/host/stays/${s.id}/feature`)).body.error.code).toBe("INSUFFICIENT_STAY_FEATURED_ALLOWANCE");
    await pkg(host.id, "BNB", 0, 1);
    expect((await as(host.auth).post(`/api/host/stays/${s.id}/feature`)).body.featured).toBe(true);
    const bad = await as(host.auth).patch(`/api/host/stays/${s.id}`, { description: "short", title: "New" });
    expect(bad.body.error.code).toBe("STAY_QUALITY");
    expect((await prisma.stayListing.findUniqueOrThrow({ where: { id: s.id } })).title).toBe(good.title);
    expect((await as(host.auth).del(`/api/host/stays/${s.id}/photos/${p.body.id}`)).body.error.code).toBe("STAY_QUALITY");
  });

  it("a BnB package expiring unpublishes its stays when no spare BnB allowance exists (Q-7)", async () => {
    const s = await create();
    await photo(s.id);
    const sub = await pkg(host.id, "BNB", 1);
    await as(host.auth).post(`/api/host/stays/${s.id}/publish`);
    await prisma.subscription.update({ where: { id: sub.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expirePackages();
    expect((await prisma.stayListing.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("UNPUBLISHED");
  });

  it("archive releases allowances and hides the stay from the host", async () => {
    const s = await create();
    expect((await as(host.auth).del(`/api/host/stays/${s.id}`)).body.status).toBe("ARCHIVED");
    expect((await as(host.auth).get(`/api/host/stays/${s.id}`)).status).toBe(404);
    expect((await as(host.auth).get("/api/host/stays")).body).toHaveLength(0);
  });
});
