// W3-11 (A-49 §17.4): table-driven state machine — every action from every status is allowed exactly where
// §17.4 allows it — and the authorisation matrix (guest / host / other user / admin / anonymous).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import request from "supertest";
import { ReservationStatus as S } from "@prisma/client";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { addDays, todayNairobi, toDate } from "../src/modules/stays/pricing";
import { prisma, truncateAll } from "./support/db";

let hostId: string, guestId: string, listingId: string;
let seq = 0;

async function inStatus(status: S) {
  const today = toDate(todayNairobi());
  const n = seq++;
  // Created directly in a status (no ledger entry needed); check-in today so a no-show is in range.
  const checkIn = today;
  return prisma.reservation.create({
    data: {
      code: `CS-SM${String(n).padStart(4, "0")}`, listingId, guestId, hostId, checkIn, checkOut: addDays(checkIn, 2), nights: 2, guests: 1, status,
      paymentMode: status === S.REQUESTED ? null : "PAY_ON_ARRIVAL", nightlyPriceKes: 1000, subtotalKes: 2000, feesKes: 0, discountsKes: 0, totalKes: 2000,
      cancellationPolicy: "FLEXIBLE", checkInTime: "10:00", checkOutTime: "10:00", idempotencyKey: `sm-${n}`,
      holdExpiresAt: status === S.REQUESTED ? new Date(Date.now() + 3_600_000) : null,
      paymentDueAt: status === S.AWAITING_PAYMENT ? new Date(Date.now() + 3_600_000) : null,
      cancelFinalStatus: status === S.CANCELLATION_REFUND_PENDING ? S.CANCELLED_BY_HOST : null,
      reversalReference: status === S.CANCELLATION_REFUND_PENDING ? "REV1234567" : null,
    },
  });
}

/** §17.4: where each action may start. */
const TABLE: [string, S[], (id: string) => Promise<unknown>][] = [
  ["accept", [S.REQUESTED], (id) => engine.accept(hostId, id, "PAY_ON_ARRIVAL")],
  ["decline", [S.REQUESTED], (id) => engine.decline(hostId, id)],
  ["submit payment", [S.AWAITING_PAYMENT], (id) => engine.submitPayment(guestId, id, "QWE123RTY9")],
  ["confirm payment", [S.PAYMENT_SUBMITTED], (id) => engine.confirmPayment(hostId, id)],
  ["decline payment", [S.PAYMENT_SUBMITTED], (id) => engine.declinePayment(hostId, id, "REV1234567")],
  ["guest cancel", [S.REQUESTED, S.AWAITING_PAYMENT, S.PAYMENT_SUBMITTED, S.CONFIRMED], (id) => engine.cancel("GUEST", guestId, id, { wasPaid: false, reasonCode: "CHANGE_OF_PLANS" })],
  ["host cancel", [S.CONFIRMED], (id) => engine.cancel("HOST", hostId, id, { wasPaid: false, reasonCode: "EMERGENCY" })],
  ["no-show", [S.CONFIRMED], (id) => engine.noShow(hostId, id)],
  ["refund confirmed", [S.CANCELLATION_REFUND_PENDING], (id) => engine.refundConfirmation(guestId, id, true)],
  ["payment outcome", [S.COMPLETED], (id) => engine.paymentOutcome(hostId, id, true)],
  ["open dispute", [S.PAYMENT_SUBMITTED, S.CONFIRMED, S.COMPLETED, S.NO_SHOW, S.CANCELLATION_REFUND_PENDING, S.CANCELLED_BY_GUEST, S.CANCELLED_BY_HOST, S.CANCELLED_BY_ADMIN, S.REFUNDED], (id) => engine.openDispute("GUEST", guestId, id, "Something went wrong here.")],
];

beforeAll(async () => {
  await truncateAll();
  hostId = (await prisma.user.create({ data: { name: "H", email: "h@sm.cribspot.test", password: "x", role: "LISTER" } })).id;
  guestId = (await prisma.user.create({ data: { name: "G", email: "g@sm.cribspot.test", password: "x", role: "RENTER", phone: "254700000009" } })).id;
  listingId = (await prisma.stayListing.create({ data: { hostId, slug: "sm", title: "SM", status: "PUBLISHED", nightlyPriceKes: 1000, maxGuests: 2 } })).id;
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("state machine (table-driven, every action × every status)", () => {
  for (const [name, allowed, run] of TABLE) {
    it(name, async () => {
      for (const status of Object.values(S)) {
        const r = await inStatus(status);
        const outcome = await run(r.id).then(
          () => "ok",
          (e: { code?: string; httpStatus?: number }) => `${e.httpStatus ?? 500}:${e.code}`
        );
        if (allowed.includes(status)) expect(outcome, `${name} from ${status}`).toBe("ok");
        else expect(outcome, `${name} from ${status}`).toMatch(/^409:/);
      }
    });
  }
});

describe("authorisation matrix", () => {
  const app = createApp();
  it("guest / host / other user / admin / anonymous on reservation endpoints", async () => {
    const other = await prisma.user.create({ data: { name: "O", email: "o@sm.cribspot.test", password: "x", role: "LISTER" } });
    const admin = await prisma.user.create({ data: { name: "A", email: "a@sm.cribspot.test", password: "x", role: "ADMIN" } });
    const tok = (id: string, role: string) => `Bearer ${generateToken({ id, role: role as "ADMIN" })}`;
    const who = { guest: tok(guestId, "RENTER"), host: tok(hostId, "LISTER"), other: tok(other.id, "LISTER"), admin: tok(admin.id, "ADMIN"), anonymous: null as string | null };
    const r = await inStatus(S.CONFIRMED);
    const call = async (method: "get" | "post", path: string, auth: string | null, body: object = {}) => {
      const q = request(app)[method](path);
      if (auth) q.set("Authorization", auth);
      return (method === "post" ? q.send(body) : q).then((x) => x.status);
    };
    const matrix: [string, "get" | "post", string, Record<keyof typeof who, number>, object?][] = [
      ["guest view", "get", `/api/reservations/${r.id}`, { guest: 200, host: 404, other: 404, admin: 404, anonymous: 401 }],
      ["payment instructions", "get", `/api/reservations/${r.id}/payment-instructions`, { guest: 200, host: 200, other: 404, admin: 200, anonymous: 401 }],
      ["host view", "get", `/api/host/reservations/${r.id}`, { guest: 403, host: 200, other: 404, admin: 403, anonymous: 401 }],
      ["host no-show", "post", `/api/host/reservations/${r.id}/no-show`, { guest: 403, host: 200, other: 404, admin: 403, anonymous: 401 }],
      ["admin view", "get", `/api/admin/reservations/${r.id}`, { guest: 403, host: 403, other: 403, admin: 200, anonymous: 401 }],
    ];
    for (const [name, method, path, expected, body] of matrix) {
      for (const k of ["anonymous", "guest", "other", "admin", "host"] as const) {
        expect(await call(method, path, who[k], body), `${name} as ${k}`).toBe(expected[k]);
      }
    }
  });
});
