// W3-5 (A-49 §17.3): host payment methods — encrypted bank numbers, ownership, gated reveal, no values in logs.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { logger } from "../src/lib/logger";
import { snapshotMethods } from "../src/modules/stays/paymentMethods";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
const ACCOUNT = "0123456789012";
type U = { id: string; auth: string };
let host: U, guest: U, stranger: U, admin: U, otherHost: U;
const mk = async (email: string, role: "LISTER" | "RENTER" | "ADMIN"): Promise<U> => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role, phone: null } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const call = (u: U | null, method: "get" | "post" | "put" | "delete", url: string, body?: object) => {
  const r = request(app)[method](url);
  if (u) r.set("Authorization", u.auth);
  return body ? r.send(body) : r;
};
const bank = { type: "BANK_TRANSFER", bankName: "KCB", bankBranch: "Moi Avenue", accountName: "Jane Host", bankAccountNumber: ACCOUNT };

async function reservation(status: "REQUESTED" | "AWAITING_PAYMENT" | "CONFIRMED") {
  const listing = await prisma.stayListing.create({ data: { hostId: host.id, slug: `s-${Math.random()}`, title: "Stay" } });
  const snapshot = await snapshotMethods(prisma as never, host.id);
  return prisma.reservation.create({
    data: {
      code: `CS-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      listingId: listing.id,
      guestId: guest.id,
      hostId: host.id,
      checkIn: new Date("2027-05-01"),
      checkOut: new Date("2027-05-03"),
      nights: 2,
      guests: 2,
      status,
      paymentMode: status === "REQUESTED" ? null : "PAY_NOW",
      nightlyPriceKes: 5000,
      subtotalKes: 10000,
      feesKes: 0,
      discountsKes: 0,
      totalKes: 10000,
      cancellationPolicy: "MODERATE",
      checkInTime: "14:00",
      checkOutTime: "10:00",
      paymentInstructions: status === "REQUESTED" ? undefined : (JSON.parse(JSON.stringify(snapshot)) as object),
      idempotencyKey: `k-${Math.random()}`,
    },
  });
}

beforeEach(async () => {
  await truncateAll();
  host = await mk("h@pm.cribspot.test", "LISTER");
  otherHost = await mk("o@pm.cribspot.test", "LISTER");
  guest = await mk("g@pm.cribspot.test", "RENTER");
  stranger = await mk("s@pm.cribspot.test", "RENTER");
  admin = await mk("a@pm.cribspot.test", "ADMIN");
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await prisma.$disconnect();
});

describe("host payment methods", () => {
  it("validates each type; bank account numbers are encrypted at rest and decrypted only for the host", async () => {
    expect((await call(host, "post", "/api/host/payment-methods", { type: "MPESA_PAYBILL", businessNumber: "12ab", accountReference: "x" })).status).toBe(400);
    expect((await call(host, "post", "/api/host/payment-methods", { type: "MPESA_TILL", tillNumber: "123456", hostId: otherHost.id })).status).toBe(400);
    expect((await call(host, "post", "/api/host/payment-methods", { type: "MPESA_PAYBILL", businessNumber: "247247", accountReference: "HOST-1" })).status).toBe(201);
    expect((await call(host, "post", "/api/host/payment-methods", { type: "MPESA_SEND_MONEY", phoneNumber: "0712 345 678", accountName: "Jane" })).body.phoneNumber).toBe("254712345678");
    const b = await call(host, "post", "/api/host/payment-methods", bank);
    expect(b.status).toBe(201);
    expect(b.body.bankAccountNumber).toBe(ACCOUNT);
    const row = await prisma.hostPaymentMethod.findUniqueOrThrow({ where: { id: b.body.id } });
    expect(row.bankAccountNumberEnc).toMatch(/^v1:/);
    expect(JSON.stringify(row)).not.toContain(ACCOUNT);
    expect((await call(host, "get", "/api/host/payment-methods")).body).toHaveLength(3);
    expect((await call(otherHost, "put", `/api/host/payment-methods/${b.body.id}`, bank)).status).toBe(404);
    expect((await call(otherHost, "delete", `/api/host/payment-methods/${b.body.id}`)).status).toBe(404);
    expect((await call(guest, "get", "/api/host/payment-methods")).status).toBe(403);
  });
});

describe("gated reveal (authorisation matrix)", () => {
  it("guest only once accepted; host and admin always; others 404; anonymous 401; reveals recorded without values", async () => {
    await call(host, "post", "/api/host/payment-methods", bank);
    const requested = await reservation("REQUESTED");
    expect((await call(guest, "get", `/api/reservations/${requested.id}/payment-instructions`)).body.error.code).toBe("NOT_YET_AVAILABLE");
    const r = await reservation("AWAITING_PAYMENT");
    const url = `/api/reservations/${r.id}/payment-instructions`;
    const g = await call(guest, "get", url);
    expect(g.status).toBe(200);
    expect(g.body.methods[0].bankAccountNumber).toBe(ACCOUNT);
    expect(g.body.warning).toMatch(/Pay only/);
    expect((await call(host, "get", url)).status).toBe(200);
    expect((await call(admin, "get", url)).status).toBe(200);
    expect((await call(stranger, "get", url)).status).toBe(404);
    expect((await call(otherHost, "get", url)).status).toBe(404);
    expect((await call(null, "get", url)).status).toBe(401);
    const events = await prisma.reservationEvent.findMany({ where: { reservationId: r.id, type: "PAYMENT_INSTRUCTIONS_VIEWED" } });
    expect(events.map((e) => e.actorType).sort()).toEqual(["ADMIN", "GUEST", "HOST"]);
    expect(JSON.stringify(events)).not.toContain(ACCOUNT);
    // The reservation snapshot keeps the bank number encrypted.
    expect(JSON.stringify((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).paymentInstructions)).not.toContain(ACCOUNT);
  });

  it("values never reach the logs (create, list, reveal)", async () => {
    const seen: string[] = [];
    for (const level of ["trace", "debug", "info", "warn", "error", "fatal"] as const) {
      vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
        seen.push(JSON.stringify(args));
      }) as never);
    }
    await call(host, "post", "/api/host/payment-methods", bank);
    await call(host, "get", "/api/host/payment-methods");
    const r = await reservation("CONFIRMED");
    await call(guest, "get", `/api/reservations/${r.id}/payment-instructions`);
    expect(seen.join("\n")).not.toContain(ACCOUNT);
  });
});
