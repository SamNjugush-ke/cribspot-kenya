// T-039b (R-H10): listing write contracts — over-posting rejected, nested units/images bounded,
// and the payloads the existing web screens send still accepted.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let lister: { id: string; auth: string }, other: { id: string; auth: string };
let ipSeq = 0;
const ip = () => `10.8.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`;
const create = (body: unknown, who = lister) => request(app).post("/api/properties").set("Authorization", who.auth).set("X-Forwarded-For", ip()).send(body as object);
const update = (id: string, body: unknown, who = lister) =>
  request(app).patch(`/api/properties/${id}`).set("Authorization", who.auth).set("X-Forwarded-For", ip()).send(body as object);

async function user(name: string) {
  const u = await prisma.user.create({ data: { name, email: `${name}@lc.cribspot.test`, password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER" } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role: "LISTER" })}` };
}

beforeEach(async () => {
  await truncateAll();
  lister = await user("lister");
  other = await user("other");
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("over-posting", () => {
  it("create: listerId, consumedSlot or a non-DRAFT status → 400 FORBIDDEN_FIELDS and nothing created", async () => {
    for (const extra of [{ listerId: "someone-else" }, { consumedSlot: true }, { status: "PUBLISHED" }, { lister: { id: "x" } }]) {
      const r = await create({ title: "T", ...extra });
      expect(r.status, JSON.stringify(extra)).toBe(400);
      expect(r.body.code).toBe("FORBIDDEN_FIELDS");
    }
    expect(await prisma.property.count()).toBe(0);
  });

  it("update: listerId → 400 and the owner is unchanged", async () => {
    const p = await prisma.property.create({ data: { title: "Mine", location: "L", description: "D", listerId: lister.id } });
    const r = await update(p.id, { listerId: other.id });
    expect(r.status).toBe(400);
    expect((await prisma.property.findUniqueOrThrow({ where: { id: p.id } })).listerId).toBe(lister.id);
  });

  it("nested units cannot point at another listing; unknown keys are stripped", async () => {
    const foreign = await prisma.property.create({ data: { title: "Theirs", location: "L", description: "D", listerId: other.id } });
    const r = await create({
      title: "Mine",
      id: "chosen-id",
      units: [{ type: "Apartment", bedrooms: 2, bathrooms: 1, rent: 30000, available: 1, propertyId: foreign.id, id: "u1" }],
    });
    expect(r.status).toBe(201);
    const id = r.body.property.id as string;
    expect(id).toBeTruthy();
    expect(id).not.toBe("chosen-id");
    expect(await prisma.unit.count({ where: { propertyId: foreign.id } })).toBe(0);
    expect(await prisma.unit.count({ where: { propertyId: id } })).toBe(1);
  });
});

describe("bounds", () => {
  it("negative or absurd numbers, too many units and unsafe image URLs → 400 VALIDATION_ERROR", async () => {
    const unit = { type: "Apartment", bedrooms: 1, bathrooms: 1, rent: 1000, available: 1 };
    for (const body of [
      { units: [{ ...unit, rent: -5 }] },
      { units: [{ ...unit, bedrooms: 1000 }] },
      { units: Array.from({ length: 51 }, () => unit) },
      { images: [{ url: "javascript:alert(1)" }] },
      { title: "x".repeat(201) },
    ]) {
      const r = await create(body);
      expect(r.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect(r.body.code).toBe("VALIDATION_ERROR");
    }
    expect((await create({ images: [{ url: "/uploads/properties/a.png" }] })).status).toBe(201);
  });
});

describe("existing screens keep working", () => {
  it("wizard draft (with status DRAFT), wizard units, and the 'My listings' edit dialog (no featured since T-035)", async () => {
    const draft = await create({ title: "Draft", description: "D", location: "Kilimani", county: "Nairobi", area: "Kilimani", status: "DRAFT" });
    expect(draft.status).toBe(201);
    const draftId = draft.body.property.id as string;
    expect(draft.body.property.status).toBe("DRAFT");

    const units = await update(draftId, { units: [{ type: "Bedsitter", bedrooms: 0, bathrooms: 1, rent: 8000, available: 2 }], amenities: ["Water"] });
    expect(units.status).toBe(200);
    expect(units.body.units[0]).toMatchObject({ count: 2, rented: 0, status: "AVAILABLE" });

    const edit = await update(draftId, {
      title: "Edited",
      location: "Kilimani",
      description: "D2",
      county: "Nairobi",
      constituency: null,
      ward: null,
      amenities: [],
      units: [{ type: "Apartment", bedrooms: 2, bathrooms: 1, rent: 30000, available: 1, count: 1, rented: 0, status: "AVAILABLE" }],
    });
    expect(edit.status).toBe(200);
    expect(edit.body.title).toBe("Edited");
  });
});
