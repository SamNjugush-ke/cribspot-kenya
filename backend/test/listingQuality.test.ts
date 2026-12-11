// T-058 (R-L8, R-L11; A-46 as amended by the H-027 ruling of 20 Nov 2026): listing data quality.
import fs from "fs";
import path from "path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { listingQualityProblems, UNIT_TYPE_GROUPS, UNIT_TYPES, unitTypeGroup } from "../src/modules/properties/listingQuality";
import { prisma, truncateAll } from "./support/db";

const repo = path.resolve(__dirname, "..", "..");
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), "utf8");
const groupsBlock = (src: string) => {
  const m = src.match(/\/\* UNIT_TYPE_GROUPS:BEGIN \*\/\s*export const UNIT_TYPE_GROUPS = (\{[\s\S]*?\}) as const;\s*\/\* UNIT_TYPE_GROUPS:END \*\//);
  if (!m) throw new Error("UNIT_TYPE_GROUPS block not found");
  return JSON.parse(m[1]);
};

describe("unit types (every type used in the code is in exactly one group)", () => {
  it("the groups are disjoint (case-insensitive) and follow the ruling", () => {
    const all = Object.values(UNIT_TYPE_GROUPS).flatMap((g) => g.types.map((t) => t.toLowerCase()));
    expect(new Set(all).size).toBe(all.length);
    expect(UNIT_TYPE_GROUPS.RESIDENTIAL).toMatchObject({ bedroomsMin: 1, bedroomsMax: 10 });
    expect(UNIT_TYPE_GROUPS.SINGLE_ROOM).toMatchObject({ bedroomsMin: 0, bedroomsMax: 1 });
    expect(UNIT_TYPE_GROUPS.COMMERCIAL).toMatchObject({ bedroomsMin: 0, bedroomsMax: 0 });
    for (const t of ["Apartment", "Bungalow", "Townhouse", "Mansion"]) expect(unitTypeGroup(t)).toBe("RESIDENTIAL");
    for (const t of ["Bedsitter", "Studio", "Hostel", "Studio/Bedsitter"]) expect(unitTypeGroup(t)).toBe("SINGLE_ROOM");
    for (const t of ["Shop", "Office", "Warehouse"]) expect(unitTypeGroup(t)).toBe("COMMERCIAL");
    expect(unitTypeGroup(" apartment ")).toBe("RESIDENTIAL");
    expect(unitTypeGroup("2 Bedroom")).toBeNull();
  });

  it("the frontend copy of the table equals the server's", () => {
    expect(groupsBlock(read("frontend/src/lib/listingRules.ts"))).toEqual(groupsBlock(read("backend/src/modules/properties/listingQuality.groups.ts")));
  });

  it("every unit type listed anywhere in the frontend or backend code is grouped", () => {
    const found = new Set<string>();
    // Search filter values.
    const constants = read("frontend/src/lib/constants.ts").match(/PROPERTY_TYPES = \[([\s\S]*?)\]/)![1];
    for (const m of constants.matchAll(/"([^"]+)"/g)) found.add(m[1]);
    // Lister options.
    const options = read("frontend/src/lib/listingRules.ts").match(/UNIT_TYPE_OPTIONS: string\[\] = \[([\s\S]*?)\]/)![1];
    for (const m of options.matchAll(/"([^"]+)"/g)) found.add(m[1]);
    // Any other literal list of types, select option or default type in the source trees.
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(tsx?|js)$/.test(e.name) ? [path.join(dir, e.name)] : []));
    for (const f of [...walk(path.join(repo, "frontend/src")), ...walk(path.join(repo, "backend/src"))]) {
      const src = fs.readFileSync(f, "utf8");
      // Arrays made only of string literals that include "Apartment" (option lists).
      for (const arr of src.matchAll(/\[\s*((?:["'][^"'\n]+["']\s*,\s*)*["'][^"'\n]+["']\s*,?\s*)\]/g)) {
        if (!/["']Apartment["']/.test(arr[1])) continue;
        for (const m of arr[1].matchAll(/["']([^"']+)["']/g)) found.add(m[1]);
      }
      for (const m of src.matchAll(/<SelectItem value=["']([^"']+)["']/g)) if (f.includes("listing")) found.add(m[1]);
      // Each unit-type option shows its own name (H-027: Mansion, Hostel, Office, Shop were labelled "Townhouse").
      for (const m of src.matchAll(/<(?:SelectItem|option) value=["']([^"']+)["']>\s*([^<{]+?)\s*</g)) {
        if (unitTypeGroup(m[1]) !== null) expect(m[2], `${path.relative(repo, f)}: option "${m[1]}" is labelled "${m[2]}"`).toBe(m[1]);
      }
      for (const m of src.matchAll(/\btype:\s*["']([A-Z][A-Za-z/ ]+)["']/g)) if (unitTypeGroup(m[1]) !== null || /Apartment|Bedroom|Studio|Shop/.test(m[1])) found.add(m[1]);
    }
    expect(found.size).toBeGreaterThanOrEqual(8);
    for (const t of found) expect(unitTypeGroup(t), `unit type "${t}" is not in any group`).not.toBeNull();
    for (const t of UNIT_TYPES) expect(unitTypeGroup(t)).not.toBeNull();
  });
});

describe("the A-46 rules", () => {
  const good = { description: "A spacious, sunny unit close to shops and transport.", images: [{ url: "/uploads/x.png" }] };
  const codes = (units: object[], extra: object = {}) => listingQualityProblems({ ...good, units, ...extra }).map((p) => `${p.field}:${p.code}`);
  const unit = (type: string, bedrooms: number, bathrooms = 1, rent = 20000) => ({ type, bedrooms, bathrooms, rent });

  it("accepts listings within every rule", () => {
    expect(codes([unit("Apartment", 1), unit("Mansion", 10, 13), unit("Bedsitter", 0, 0, 1000), unit("Hostel", 1), unit("Shop", 0, 0, 1_000_000), unit("Warehouse", 0, 3)])).toEqual([]);
  });
  it("bedrooms must match the unit type", () => {
    expect(codes([unit("Apartment", 0)])).toEqual(["bedrooms:BEDROOMS_INCONSISTENT"]);
    expect(codes([unit("Townhouse", 11)])).toEqual(["bedrooms:BEDROOMS_INCONSISTENT"]);
    expect(codes([unit("Studio", 2)])).toEqual(["bedrooms:BEDROOMS_INCONSISTENT"]);
    expect(codes([unit("Shop", 4)])).toEqual(["bedrooms:BEDROOMS_INCONSISTENT"]); // R-L11
  });
  it("bathrooms 0 to bedrooms + 3; rent KES 1,000 to 1,000,000; unknown type", () => {
    expect(codes([unit("Apartment", 2, 6)])).toEqual(["bathrooms:BATHROOMS_OUT_OF_RANGE"]);
    expect(codes([unit("Apartment", 2, 5)])).toEqual([]);
    expect(codes([unit("Apartment", 2, 1, 1)])).toEqual(["rent:RENT_OUT_OF_RANGE"]); // R-L11 (KES 1 rent)
    expect(codes([unit("Apartment", 2, 1, 999)])).toEqual(["rent:RENT_OUT_OF_RANGE"]);
    expect(codes([unit("Apartment", 2, 1, 1_000_001)])).toEqual(["rent:RENT_OUT_OF_RANGE"]);
    expect(codes([unit("2 Bedroom", 2)])).toEqual(["type:UNKNOWN_UNIT_TYPE"]);
  });
  it("description of at least 30 characters and at least one photo", () => {
    expect(codes([unit("Apartment", 1)], { description: " 29 characters long, exactly " })).toEqual(["description:DESCRIPTION_TOO_SHORT"]);
    expect(codes([unit("Apartment", 1)], { images: [] })).toEqual(["images:PHOTO_REQUIRED"]);
  });
});

describe("enforcement on publish and edit (API)", () => {
  const app = createApp();
  let auth: string;
  let listerId: string;
  let ipSeq = 0;
  const ip = () => `10.58.${Math.floor(ipSeq / 200)}.${ipSeq++ % 200}`;
  const api = (m: "post" | "patch", url: string) => request(app)[m](url).set("Authorization", auth).set("X-Forwarded-For", ip());
  const base = {
    title: "Two-bedroom flat",
    location: "Kilimani",
    description: "A spacious, sunny unit close to shops and transport.",
    county: "Nairobi",
    constituency: "Dagoretti North",
    ward: "Kilimani",
  };
  const goodUnit = { type: "Apartment", bedrooms: 2, bathrooms: 1, rent: 30000, available: 1 };
  const draft = (unit: object = goodUnit, extra: object = {}) =>
    prisma.property.create({
      data: { ...base, ...extra, listerId, units: { create: [{ count: 1, rented: 0, status: "AVAILABLE", ...goodUnit, ...unit }] }, images: { create: [{ url: "/uploads/properties/x/a.png" }] } },
    });

  beforeEach(async () => {
    await truncateAll();
    const u = await prisma.user.create({ data: { name: "L", email: "l@q.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "LISTER", phone: "254711000120" } });
    listerId = u.id;
    auth = `Bearer ${generateToken({ id: u.id, role: "LISTER" })}`;
    const plan = await prisma.subscriptionPlan.create({ data: { name: "Q", price: 1, durationInDays: 30, totalListings: 10, featuredListings: 0 } });
    await prisma.subscription.create({ data: { userId: u.id, planId: plan.id, startedAt: new Date(), expiresAt: new Date(Date.now() + 30 * 86_400_000), remainingListings: 10, remainingFeatured: 0, isActive: true } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("publishing a listing that breaks a rule → 400 LISTING_QUALITY with per-field problems; nothing used", async () => {
    const shop = await draft({ type: "Shop", bedrooms: 4, rent: 1 }); // the R-L11 case
    const r = await api("patch", `/api/properties/${shop.id}/publish`);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("LISTING_QUALITY");
    expect(r.body.problems.map((p: { field: string; unit: number }) => `${p.unit}:${p.field}`).sort()).toEqual(["0:bedrooms", "0:rent"]);
    expect(r.body.problems.find((p: { field: string }) => p.field === "bedrooms").message).toBe("Shop: bedrooms must be 0.");
    expect((await prisma.property.findUniqueOrThrow({ where: { id: shop.id } })).status).toBe("DRAFT");
    expect(await prisma.allowanceAllocation.count()).toBe(0);
    expect((await prisma.subscription.findFirstOrThrow()).remainingListings).toBe(10);

    const short = await draft(goodUnit, { description: "Too short." });
    const s = await api("patch", `/api/properties/${short.id}/status`).send({ newStatus: "PUBLISHED" });
    expect(s.status).toBe(400);
    expect(s.body.problems.map((p: { code: string }) => p.code)).toEqual(["DESCRIPTION_TOO_SHORT"]);
  });

  it("a Bedsitter with 0 bedrooms and 0 bathrooms publishes (the old ≥ 1 checks are gone)", async () => {
    const p = await draft({ type: "Bedsitter", bedrooms: 0, bathrooms: 0, rent: 8000 });
    const r = await api("patch", `/api/properties/${p.id}/publish`);
    expect(r.status).toBe(200);
    expect(r.body.property.status).toBe("PUBLISHED");
  });

  it("publishNow at creation applies the rules; an unknown unit type is rejected on every create", async () => {
    const bad = await api("post", "/api/properties").send({ ...base, units: [{ ...goodUnit, rent: 500 }], images: [{ url: "/uploads/x.png" }], publishNow: true });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("LISTING_QUALITY");
    const unknown = await api("post", "/api/properties").send({ ...base, units: [{ ...goodUnit, type: "2 Bedroom" }] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.problems[0]).toMatchObject({ field: "type", unit: 0, code: "UNKNOWN_UNIT_TYPE" });
    expect(await prisma.property.count()).toBe(0);
    const ok = await api("post", "/api/properties").send({ ...base, units: [goodUnit], images: [{ url: "/uploads/x.png" }], publishNow: true });
    expect(ok.status).toBe(201);
  });

  it("edits: a live listing must keep every rule (nothing saved otherwise); drafts may be incomplete but never use an unknown type", async () => {
    const live = await draft();
    expect((await api("patch", `/api/properties/${live.id}/publish`)).status).toBe(200);
    const bad = await api("patch", `/api/properties/${live.id}`).send({ title: "Renamed", units: [{ ...goodUnit, bedrooms: 0 }] });
    expect(bad.status).toBe(400);
    expect(bad.body.problems[0]).toMatchObject({ field: "bedrooms", unit: 0 });
    const after = await prisma.property.findUniqueOrThrow({ where: { id: live.id }, include: { units: true } });
    expect(after.title).toBe(base.title);
    expect(after.units[0].bedrooms).toBe(2);
    expect((await api("patch", `/api/properties/${live.id}`).send({ description: "Short." })).status).toBe(400);
    expect((await api("patch", `/api/properties/${live.id}`).send({ title: "Renamed" })).status).toBe(200);

    const d = await draft(goodUnit, { description: "" });
    expect((await api("patch", `/api/properties/${d.id}`).send({ units: [{ ...goodUnit, rent: 500 }] })).status).toBe(200);
    const unk = await api("patch", `/api/properties/${d.id}`).send({ units: [{ ...goodUnit, type: "Villa" }] });
    expect(unk.status).toBe(400);
    expect(unk.body.code).toBe("LISTING_QUALITY");
  });

  it("existing live listings are not touched until edited; an edit then requires the rules", async () => {
    const legacy = await draft({ rent: 1, type: "Shop", bedrooms: 4 }, { status: "PUBLISHED", publishedAt: new Date() });
    const pub = await request(app).get("/api/properties").query({ status: "PUBLISHED" });
    expect(pub.body.items.map((p: { id: string }) => p.id)).toContain(legacy.id);
    const r = await api("patch", `/api/properties/${legacy.id}`).send({ title: "New title" });
    expect(r.status).toBe(400);
    expect((await prisma.property.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe("PUBLISHED");
  });
});

describe("W3-0b (H-028): A-46 on admin edits and admin publishing", () => {
  const app = createApp();
  let admin: string;
  let listerId: string;
  const base = { title: "Flat", location: "Kilimani", description: "A spacious, sunny unit close to shops and transport.", county: "Nairobi", constituency: "Dagoretti North", ward: "Kilimani" };
  const make = (status: "DRAFT" | "PUBLISHED", unit: object) =>
    prisma.property.create({
      data: { ...base, status, listerId, units: { create: [{ type: "Apartment", bedrooms: 2, bathrooms: 1, rent: 30000, available: 1, count: 1, rented: 0, status: "AVAILABLE", ...unit }] }, images: { create: [{ url: "/uploads/x.png" }] } },
    });
  const patch = (id: string, body: object) => request(app).patch(`/api/admin/properties/${id}`).set("Authorization", admin).send(body);

  beforeEach(async () => {
    await truncateAll();
    const a = await prisma.user.create({ data: { name: "S", email: "s@aq.cribspot.test", password: "x", role: "SUPER_ADMIN" } });
    admin = `Bearer ${generateToken({ id: a.id, role: "SUPER_ADMIN" })}`;
    listerId = (await prisma.user.create({ data: { name: "L", email: "l@aq.cribspot.test", password: "x", role: "LISTER", phone: "254711000210" } })).id;
  });

  it("admin publishing a listing that breaks a rule → 400 LISTING_QUALITY, stays DRAFT; a valid one publishes", async () => {
    const bad = await make("DRAFT", { type: "Shop", bedrooms: 4, rent: 500 });
    const r = await patch(bad.id, { status: "PUBLISHED" });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("LISTING_QUALITY");
    expect((await prisma.property.findUniqueOrThrow({ where: { id: bad.id } })).status).toBe("DRAFT");
    const good = await make("DRAFT", {});
    expect((await patch(good.id, { status: "PUBLISHED" })).status).toBe(200);
  });

  it("admin edits of a live listing must keep the rules; unknown types refused; taking it offline is always allowed", async () => {
    const live = await make("PUBLISHED", {});
    expect((await patch(live.id, { units: [{ type: "Apartment", bedrooms: 0, bathrooms: 1, rent: 30000, available: 1 }] })).status).toBe(400);
    expect((await patch(live.id, { description: "short" })).status).toBe(400);
    expect((await patch(live.id, { units: [{ type: "Villa", bedrooms: 2, bathrooms: 1, rent: 30000, available: 1 }] })).body.code).toBe("LISTING_QUALITY");
    const legacy = await make("PUBLISHED", { type: "Shop", bedrooms: 4, rent: 1 });
    const off = await patch(legacy.id, { status: "UNPUBLISHED", reason: "Bad data" });
    expect(off.status).toBe(200);
    expect((await prisma.property.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe("UNPUBLISHED");
    const arch = await request(app).delete(`/api/admin/properties/${live.id}`).set("Authorization", admin).send({});
    expect(arch.status).toBe(200);
  });
});
