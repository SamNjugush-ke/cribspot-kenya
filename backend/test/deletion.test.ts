// T-049 (D-36, R-M12): archive instead of delete; payment history survives; conversations keep a valid listing link.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { publishInTx } from "../src/modules/allowances/allowance.service";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let lister: { id: string; auth: string };
let admin: string;
let listingId: string;

beforeEach(async () => {
  await truncateAll();
  const l = await prisma.user.create({ data: { name: "L", email: "l@del.cribspot.test", password: "x", role: "LISTER", phone: "254711000016" } });
  const a = await prisma.user.create({ data: { name: "A", email: "a@del.cribspot.test", password: "x", role: "SUPER_ADMIN" } });
  lister = { id: l.id, auth: `Bearer ${generateToken({ id: l.id, role: "LISTER" })}` };
  admin = `Bearer ${generateToken({ id: a.id, role: "SUPER_ADMIN" })}`;
  const plan = await prisma.subscriptionPlan.create({ data: { name: "P", price: 1, durationInDays: 30, totalListings: 2, featuredListings: 0 } });
  await prisma.subscription.create({ data: { userId: l.id, planId: plan.id, startedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), remainingListings: 2, remainingFeatured: 0, isActive: true } });
  const p = await prisma.property.create({
    data: { title: "Flat", location: "L", description: "D", listerId: l.id, images: { create: [{ url: "/uploads/properties/x/a.png" }] } },
  });
  listingId = p.id;
  await prisma.$transaction((tx) => publishInTx(tx, l.id, p.id));
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("archive instead of delete", () => {
  it("owner delete archives: gone for the owner and the public, kept for admins and history", async () => {
    const d = await request(app).delete(`/api/properties/${listingId}`).set("Authorization", lister.auth);
    expect(d.status).toBe(200);
    const row = await prisma.property.findUniqueOrThrow({ where: { id: listingId }, include: { images: true } });
    expect(row.status).toBe("ARCHIVED");
    expect(row.archivedAt).not.toBeNull();
    expect(row.images).toHaveLength(1); // history kept
    const alloc = await prisma.allowanceAllocation.findFirstOrThrow({ where: { propertyId: listingId } });
    expect(alloc.releaseReason).toBe("ARCHIVED");

    expect((await request(app).get(`/api/properties/${listingId}`)).status).toBe(404);
    expect((await request(app).get(`/api/properties/${listingId}`).set("Authorization", lister.auth)).status).toBe(404);
    expect((await request(app).get(`/api/properties/${listingId}`).set("Authorization", admin)).status).toBe(200);
    const mine = await request(app).get("/api/properties/mine").set("Authorization", lister.auth);
    expect(mine.body.items).toHaveLength(0);
    expect(mine.body.counts.total).toBe(0);
    expect((await request(app).patch(`/api/properties/${listingId}`).set("Authorization", lister.auth).send({ title: "Back" })).status).toBe(404);
    expect((await request(app).patch(`/api/properties/${listingId}/publish`).set("Authorization", lister.auth)).status).toBe(404);
  });

  it("admin delete archives too, audited", async () => {
    expect((await request(app).delete(`/api/admin/properties/${listingId}`).set("Authorization", admin)).status).toBe(200);
    expect((await prisma.property.findUniqueOrThrow({ where: { id: listingId } })).status).toBe("ARCHIVED");
    expect(await prisma.auditLog.count({ where: { action: "ADMIN_PROPERTY_ARCHIVED", targetId: listingId } })).toBe(1);
  });
});

describe("database rules", () => {
  it("a user with payments cannot be deleted (payment history is kept)", async () => {
    // A user whose only row is a payment, so nothing else can block the delete.
    const plan = await prisma.subscriptionPlan.findFirstOrThrow();
    const payer = await prisma.user.create({ data: { name: "P", email: "payer@del.cribspot.test", password: "x", role: "RENTER" } });
    await prisma.payment.create({ data: { userId: payer.id, planId: plan.id, amount: 1, status: "SUCCESS", provider: "MPESA" } });
    await expect(prisma.user.delete({ where: { id: payer.id } })).rejects.toMatchObject({ code: "P2003" });
    expect(await prisma.payment.count({ where: { userId: payer.id } })).toBe(1);
    // and a user without payments can still be deleted
    const other = await prisma.user.create({ data: { name: "O", email: "other@del.cribspot.test", password: "x", role: "RENTER" } });
    await prisma.user.delete({ where: { id: other.id } });
  });

  it("a conversation can only link an existing listing; deleting the listing unlinks it", async () => {
    await expect(prisma.conversation.create({ data: { type: "DIRECT", propertyId: "no-such-listing" } })).rejects.toMatchObject({ code: "P2003" });
    const c = await prisma.conversation.create({ data: { type: "DIRECT", propertyId: listingId } });
    await prisma.$executeRawUnsafe(`DELETE FROM "AllowanceAllocation" WHERE "propertyId" = '${listingId}'`);
    await prisma.$executeRawUnsafe(`DELETE FROM "Image" WHERE "propertyId" = '${listingId}'`);
    await prisma.$executeRawUnsafe(`DELETE FROM "Property" WHERE "id" = '${listingId}'`);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: c.id } })).propertyId).toBeNull();
  });
});
