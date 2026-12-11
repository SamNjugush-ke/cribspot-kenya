// W5 CF-3 (A-54): a phone is required to publish (rentals and stays); the host's phone on a stay page is
// revealed only through POST /api/stays/{id}/contact-reveal (rate-limited, recorded as a lead) and never
// appears in search or stay data.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { REVEAL_LIMITS } from "../src/modules/properties/contactReveal.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const HOST_PHONE = "254712345678";
let hostId: string, hostAuth: string, noPhoneId: string, noPhoneAuth: string, stayId: string;

async function pkg(userId: string) {
  const plan = await prisma.subscriptionPlan.create({ data: { name: `P-${userId}`, price: 1, durationInDays: 30, scope: "MIXED", totalListings: 5, featuredListings: 0, stayListings: 5, stayFeatured: 0 } });
  await prisma.subscription.create({ data: { userId, planId: plan.id, startedAt: new Date(), expiresAt: new Date(Date.now() + 30 * 86_400_000), remainingListings: 5, remainingFeatured: 0, remainingStayListings: 5, remainingStayFeatured: 0, isActive: true } });
}
const stayData = (hostId: string, slug: string, status: "DRAFT" | "PUBLISHED") => ({
  hostId, slug, title: `Stay ${slug}`, description: "A bright, quiet flat with a balcony and fast Wi-Fi.", county: "Nairobi", area: "Kilimani",
  nightlyPriceKes: 3000, maxGuests: 2, status, publishedAt: status === "PUBLISHED" ? new Date() : null, photos: { create: [{ url: "/uploads/stays/x/a.png" }] },
});

beforeEach(async () => {
  await truncateAll();
  const h = await prisma.user.create({ data: { name: "Host Wanjiru", email: "h@ph.cribspot.test", password: "x", role: "LISTER", phone: HOST_PHONE } });
  const n = await prisma.user.create({ data: { name: "No Phone", email: "n@ph.cribspot.test", password: "x", role: "LISTER" } });
  hostId = h.id;
  noPhoneId = n.id;
  hostAuth = `Bearer ${generateToken({ id: h.id, role: "LISTER" })}`;
  noPhoneAuth = `Bearer ${generateToken({ id: n.id, role: "LISTER" })}`;
  stayId = (await prisma.stayListing.create({ data: stayData(hostId, "ph-1", "PUBLISHED") })).id;
});
afterAll(async () => {
  await prisma.$disconnect();
});

const reveal = (id: string, ip = "10.1.1.1") => request(app).post(`/api/stays/${id}/contact-reveal`).set("X-Forwarded-For", ip).send({});

describe("stay contact reveal", () => {
  it("returns only the phone, records one lead per visitor per day, never for drafts or suspended hosts", async () => {
    const r = await reveal(stayId);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ channel: "phone", value: HOST_PHONE });
    expect((await reveal(stayId)).status).toBe(200);
    expect(await prisma.contactReveal.count({ where: { stayListingId: stayId } })).toBe(1);
    expect((await prisma.contactReveal.findFirstOrThrow()).ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect((await request(app).post(`/api/stays/${stayId}/contact-reveal`).send({ channel: "email" })).status).toBe(400);

    const draft = await prisma.stayListing.create({ data: stayData(hostId, "ph-draft", "DRAFT") });
    expect((await reveal(draft.id)).body.error.code).toBe("NOT_FOUND");
    await prisma.user.update({ where: { id: hostId }, data: { hostSuspendedAt: new Date() } });
    expect((await reveal(stayId, "10.1.1.2")).status).toBe(404);
  });

  it("a host without a phone → CONTACT_NOT_AVAILABLE; rate-limited per visitor", async () => {
    const s = await prisma.stayListing.create({ data: stayData(noPhoneId, "ph-np", "PUBLISHED") });
    expect((await reveal(s.id)).body.error.code).toBe("CONTACT_NOT_AVAILABLE");
    const ip = "10.9.9.9";
    expect((await reveal(stayId, ip)).status).toBe(200);
    const { ipHash } = await prisma.contactReveal.findFirstOrThrow({ where: { stayListingId: stayId } });
    await prisma.contactReveal.createMany({ data: Array.from({ length: REVEAL_LIMITS.perVisitorPerHour }, () => ({ stayListingId: s.id, channel: "PHONE" as const, ipHash })) });
    const other = await prisma.stayListing.create({ data: stayData(hostId, "ph-2", "PUBLISHED") });
    expect((await reveal(other.id, ip)).body.error.code).toBe("RATE_LIMITED");
  });

  it("a reveal row has exactly one target (database CHECK)", async () => {
    await expect(prisma.contactReveal.create({ data: { channel: "PHONE", ipHash: "y" } })).rejects.toThrow();
  });

  it("privacy: the phone never appears in search or stay data", async () => {
    const digits = HOST_PHONE.slice(-9);
    const search = await request(app).get("/api/stays");
    const detail = await request(app).get(`/api/stays/${stayId}`);
    expect(search.status).toBe(200);
    expect(detail.status).toBe(200);
    expect(detail.body.host.name).toBe("Host Wanjiru");
    for (const body of [JSON.stringify(search.body), JSON.stringify(detail.body)]) {
      expect(body).not.toContain(digits);
      expect(body).not.toMatch(/"phone"/);
    }
  });
});

describe("a phone is required to publish (rentals and stays)", () => {
  it("a stay: 400 STAY_QUALITY with PHONE_REQUIRED (checklist too), then publishes once a phone is added", async () => {
    await pkg(noPhoneId);
    const s = await prisma.stayListing.create({ data: stayData(noPhoneId, "ph-np2", "DRAFT") });
    const mine = await request(app).get("/api/host/stays").set("Authorization", noPhoneAuth);
    expect(mine.body[0].publishProblems.map((p: { code: string }) => p.code)).toContain("PHONE_REQUIRED");
    const r = await request(app).post(`/api/host/stays/${s.id}/publish`).set("Authorization", noPhoneAuth);
    expect(r.status).toBe(400);
    expect(r.body.error.details.map((p: { code: string }) => p.code)).toEqual(["PHONE_REQUIRED"]);
    expect((await prisma.subscription.findFirstOrThrow({ where: { userId: noPhoneId } })).remainingStayListings).toBe(5);
    await prisma.user.update({ where: { id: noPhoneId }, data: { phone: "254799000111" } });
    expect((await request(app).post(`/api/host/stays/${s.id}/publish`).set("Authorization", noPhoneAuth)).status).toBe(200);
  });

  it("a rental: publish and publishNow → 400 LISTING_QUALITY PHONE_REQUIRED; nothing published", async () => {
    await pkg(noPhoneId);
    const body = { title: "Two-bed flat", location: "Kilimani", county: "Nairobi", description: "A sunny two-bedroom flat close to shops and schools.", units: [{ type: "Apartment", bedrooms: 2, bathrooms: 1, rent: 30000 }], images: [{ url: "/uploads/properties/x/a.png" }] };
    const now = await request(app).post("/api/properties").set("Authorization", noPhoneAuth).send({ ...body, publishNow: true });
    expect(now.status).toBe(400);
    expect(now.body.problems.map((p: { code: string }) => p.code)).toEqual(["PHONE_REQUIRED"]);
    const draft = await request(app).post("/api/properties").set("Authorization", noPhoneAuth).send(body);
    expect(draft.status).toBe(201);
    const id = draft.body.id ?? draft.body.property?.id;
    const pub = await request(app).patch(`/api/properties/${id}/publish`).set("Authorization", noPhoneAuth);
    expect(pub.status).toBe(400);
    expect(pub.body.code).toBe("LISTING_QUALITY");
    expect((await request(app).patch(`/api/properties/${id}/status`).set("Authorization", noPhoneAuth).send({ newStatus: "PUBLISHED" })).status).toBe(400);
    expect((await prisma.property.findUniqueOrThrow({ where: { id } })).status).toBe("DRAFT");
    // An existing published listing of a lister without a phone stays published (A-54: not touched).
    await prisma.property.update({ where: { id }, data: { status: "PUBLISHED" } });
    expect((await request(app).get(`/api/properties/${id}`)).status).toBe(200);
  });

  it("settings: a lister cannot clear their phone", async () => {
    const r = await request(app).patch(`/api/users/${hostId}`).set("Authorization", hostAuth).send({ phone: "" });
    expect(r.status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: hostId } })).phone).toBe(HOST_PHONE);
  });
});
