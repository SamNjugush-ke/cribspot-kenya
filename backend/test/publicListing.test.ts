// T-033 (R-H2, A-28, §16.8): public listing DTO, PUBLISHED by default, masked contact reveal, leads.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import type { ListingStatus, Role } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { REVEAL_LIMITS } from "../src/modules/properties/contactReveal.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const PHONE = "254700111222";

async function user(name: string, role: Role, phone: string | null = null) {
  const u = await prisma.user.create({
    data: { name, email: `${name}@pub.cribspot.test`, phone, password: await bcrypt.hash("x".repeat(12), 4), role },
  });
  return { id: u.id, email: u.email, auth: `Bearer ${generateToken({ id: u.id, role })}` };
}
const listing = (listerId: string, title: string, status: ListingStatus) =>
  prisma.property.create({ data: { title, location: "Nairobi", county: "Nairobi", description: "d", listerId, status } });

let lister: Awaited<ReturnType<typeof user>>;
let other: Awaited<ReturnType<typeof user>>;
let admin: Awaited<ReturnType<typeof user>>;
let pub: { id: string }, draft: { id: string }, unpub: { id: string };

beforeEach(async () => {
  await truncateAll();
  lister = await user("lister", "LISTER", PHONE);
  other = await user("other", "LISTER");
  admin = await user("admin", "ADMIN");
  pub = await listing(lister.id, "Published one", "PUBLISHED");
  draft = await listing(lister.id, "Draft one", "DRAFT");
  unpub = await listing(lister.id, "Unpublished one", "UNPUBLISHED");
});

afterAll(async () => {
  await prisma.$disconnect();
});

const noContact = (body: unknown) => {
  const s = JSON.stringify(body);
  expect(s).not.toContain(PHONE);
  expect(s).not.toContain("lister@pub.cribspot.test");
};

describe("public reads", () => {
  it("GET /api/properties: anonymous callers get PUBLISHED only, whatever status they ask for, and no contact", async () => {
    for (const q of [{}, { status: "DRAFT" }, { status: "ALL" }, { status: "UNPUBLISHED" }]) {
      const r = await request(app).get("/api/properties").query(q);
      expect(r.status).toBe(200);
      expect(r.body.items.map((p: { id: string }) => p.id)).toEqual([pub.id]);
      expect(Object.keys(r.body.items[0].lister).sort()).toEqual(["createdAt", "id", "name"]);
      noContact(r.body);
    }
    // a signed-in non-admin is still public
    const asOther = await request(app).get("/api/properties").query({ status: "ALL" }).set("Authorization", other.auth);
    expect(asOther.body.total).toBe(1);
  });

  it("GET /api/properties?admin=1 with an admin token: every status and the lister's contact (super-admin screens)", async () => {
    const r = await request(app).get("/api/properties").query({ admin: 1 }).set("Authorization", admin.auth);
    expect(r.body.total).toBe(3);
    expect(r.body.items[0].lister.email).toBe("lister@pub.cribspot.test");
  });

  it("GET /:id and /:id/details: non-published → 404 for the public and other users; owner and admin see it with contact", async () => {
    for (const path of [`/api/properties/${draft.id}`, `/api/properties/${unpub.id}/details`]) {
      expect((await request(app).get(path)).status).toBe(404);
      expect((await request(app).get(path).set("Authorization", other.auth)).status).toBe(404);
      const own = await request(app).get(path).set("Authorization", lister.auth);
      expect(own.status).toBe(200);
      expect(own.body.lister.phone).toBe(PHONE);
      expect((await request(app).get(path).set("Authorization", admin.auth)).status).toBe(200);
    }
    const p = await request(app).get(`/api/properties/${pub.id}`);
    expect(p.status).toBe(200);
    expect(p.body.lister).toMatchObject({ id: lister.id, name: "lister" });
    noContact(p.body);
    noContact((await request(app).get(`/api/properties/${pub.id}/details`)).body);
  });

  it("GET /:id/similar carries no contact and refuses a non-published base for the public", async () => {
    const twin = await listing(other.id, "Twin", "PUBLISHED");
    await prisma.user.update({ where: { id: other.id }, data: { phone: "254799000111" } });
    const r = await request(app).get(`/api/properties/${pub.id}/similar`);
    expect(r.status).toBe(200);
    expect(r.body.map((x: { id: string }) => x.id)).toContain(twin.id);
    expect(JSON.stringify(r.body)).not.toContain("254799000111");
    expect((await request(app).get(`/api/properties/${draft.id}/similar`)).status).toBe(404);
  });
});

describe("contact reveal", () => {
  const reveal = (id: string, channel: string, auth?: string) => {
    const r = request(app).post(`/api/properties/${id}/contact-reveal`).send({ channel });
    return auth ? r.set("Authorization", auth) : r;
  };

  it("reveals phone or email of a PUBLISHED listing, records one lead per visitor, listing and channel", async () => {
    const p = await reveal(pub.id, "phone");
    expect(p.status).toBe(200);
    expect(p.body).toEqual({ channel: "phone", value: PHONE });
    expect((await reveal(pub.id, "email")).body.value).toBe("lister@pub.cribspot.test");
    await reveal(pub.id, "phone"); // repeat: not a new lead
    const rows = await prisma.contactReveal.findMany();
    expect(rows).toHaveLength(2);
    expect(rows[0].ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain("127.0.0.1");
  });

  it("records the signed-in visitor", async () => {
    await reveal(pub.id, "phone", other.auth).expect(200);
    expect((await prisma.contactReveal.findFirstOrThrow()).userId).toBe(other.id);
  });

  it("refuses drafts, unknown listings, missing details and bad input", async () => {
    const d = await reveal(draft.id, "phone");
    expect(d.status).toBe(404);
    expect(d.body.error.code).toBe("LISTING_NOT_FOUND");
    expect((await reveal("nope", "phone")).status).toBe(404);
    const noPhone = await listing(other.id, "No phone", "PUBLISHED");
    const n = await reveal(noPhone.id, "phone");
    expect(n.status).toBe(404);
    expect(n.body.error.code).toBe("CONTACT_NOT_AVAILABLE");
    expect((await reveal(pub.id, "address")).status).toBe(400);
    expect(await prisma.contactReveal.count()).toBe(0);
  });

  it("rate-limits a visitor after the hourly maximum of new reveals (429)", async () => {
    await reveal(pub.id, "phone").expect(200);
    const { ipHash } = await prisma.contactReveal.findFirstOrThrow();
    const filler = await listing(other.id, "Filler", "PUBLISHED");
    await prisma.contactReveal.createMany({
      data: Array.from({ length: REVEAL_LIMITS.perVisitorPerHour }, () => ({ propertyId: filler.id, channel: "EMAIL" as const, ipHash })),
    });
    const r = await reveal(pub.id, "email");
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("RATE_LIMITED");
  });

  it("rate-limits a listing after its hourly maximum (429)", async () => {
    await prisma.contactReveal.createMany({
      data: Array.from({ length: REVEAL_LIMITS.perListingPerHour }, (_, i) => ({ propertyId: pub.id, channel: "PHONE" as const, ipHash: `h${i}` })),
    });
    expect((await reveal(pub.id, "phone")).status).toBe(429);
  });
});

describe("lister leads", () => {
  it("GET /api/properties/mine/contact-reveals counts reveals on the caller's own listings only", async () => {
    await request(app).post(`/api/properties/${pub.id}/contact-reveal`).send({ channel: "phone" }).expect(200);
    await request(app).post(`/api/properties/${pub.id}/contact-reveal`).send({ channel: "email" }).expect(200);
    const mine = await request(app).get("/api/properties/mine/contact-reveals").set("Authorization", lister.auth);
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ total: 2, last30Days: 2, phone: 1, email: 1 });
    expect(mine.body.byListing).toEqual([{ propertyId: pub.id, title: "Published one", total: 2 }]);
    const theirs = await request(app).get("/api/properties/mine/contact-reveals").set("Authorization", other.auth);
    expect(theirs.body.total).toBe(0);
    expect((await request(app).get("/api/properties/mine/contact-reveals")).status).toBe(401);
  });
});
