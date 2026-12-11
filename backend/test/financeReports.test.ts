// W6 step 6 (OD-6): CribSpot revenue (packages 4000, fees 4100) is always reported apart from guest funds held
// (1100, 2xxx): analytics, the finance summary, the chart of accounts, the daily reconciliation and the exports.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/utils/mailer", () => ({ sendMail: async () => ({ messageId: "x" }), verifySmtp: async () => undefined }));
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import * as engine from "../src/modules/stays/reservation.service";
import { settleStayPayment } from "../src/modules/stays/stayPayment.service";
import { releaseDueEarnings } from "../src/modules/finance/payNowMoney.service";
import { completeSuccessfulPayment } from "../src/modules/payments/mpesaCallback.service";
import { addDays, todayNairobi, toDate, ymd } from "../src/modules/stays/pricing";
import { invalidateRules } from "../src/modules/settings/platformRules";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
type U = { id: string; auth: string };
let host: U, guest: U, admin: U, superA: U;
let seq = 0;
const day = (n: number) => ymd(addDays(toDate(todayNairobi()), n));
const mk = async (email: string, role: "LISTER" | "RENTER" | "ADMIN" | "SUPER_ADMIN") => {
  const u = await prisma.user.create({ data: { name: email, email, password: "x", role, phone: `2547${String(50000000 + seq++).slice(-8)}` } });
  return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role })}` };
};
const get = (u: U, p: string) => request(app).get(p).set("Authorization", u.auth);

beforeEach(async () => {
  await truncateAll();
  invalidateRules();
  host = await mk("h@fr.cribspot.test", "LISTER");
  guest = await mk("g@fr.cribspot.test", "RENTER");
  admin = await mk("a@fr.cribspot.test", "ADMIN");
  superA = await mk("s@fr.cribspot.test", "SUPER_ADMIN");
  const listingId = (await prisma.stayListing.create({ data: { hostId: host.id, slug: "fr", title: "Report stay", status: "PUBLISHED", nightlyPriceKes: 5000, maxGuests: 2, county: "Nairobi", cancellationPolicy: "FLEXIBLE" } })).id;
  // One paid booking (KES 10,000: fee 400, host 9,600), released.
  const { reservation: r } = await engine.requestStay(guest.id, "fr-req-abcdefghijkl", { listingId, checkIn: day(20), checkOut: day(22), guests: 1 });
  await engine.accept(host.id, r.id, "PAY_NOW");
  const sp = await prisma.stayPayment.create({ data: { reservationId: r.id, guestId: guest.id, amountKes: 10_000, phone: "254712345678", idempotencyKey: "fr-sp-xxxxxxxxxxxxxxxx", checkoutRequestId: "ws_fr" } });
  await settleStayPayment(sp.id, "FRRCPT0001", 10_000, "TEST");
  await prisma.reservation.update({ where: { id: r.id }, data: { releaseAt: new Date(Date.now() - 1000) } });
  await releaseDueEarnings();
  // One package payment of KES 250.
  const plan = await prisma.subscriptionPlan.create({ data: { name: "P", price: 250, durationInDays: 30, totalListings: 1, featuredListings: 0 } });
  const pay = await prisma.payment.create({ data: { userId: host.id, planId: plan.id, amount: 250, status: "PENDING", externalRef: "ws_pkg" } });
  await completeSuccessfulPayment(pay.id, "PKGRCPT001");
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("revenue separation", () => {
  it("analytics: revenue = packages + fees; guest money is reported apart and never added", async () => {
    const s = (await get(admin, "/api/analytics/summary")).body;
    expect(s.payments.totalAmountKes).toBe(250); // package payments only
    expect(s.revenue).toEqual({ packagesKes: 250, feesKes: 400, totalKes: 650 });
    expect(s.guestFunds).toMatchObject({ heldKes: 9_600, availableHostKes: 9_600, pendingHostKes: 0 });
    const months = (await get(admin, "/api/analytics/revenue")).body as { total: number; packages: number; fees: number }[];
    expect(months.reduce((a, m) => a + m.total, 0)).toBe(650);
  });

  it("finance summary, chart of accounts and exports (VIEW_LEDGER: super admin by default)", async () => {
    expect((await get(admin, "/api/admin/finance/summary")).status).toBe(403);
    const s = (await get(superA, "/api/admin/finance/summary")).body;
    expect(s.revenue).toMatchObject({ packagesKes: 250, feesKes: 400, totalKes: 650 });
    expect(s.guestFunds).toMatchObject({ heldKes: 9_600, liabilitiesKes: 9_600 });
    expect(s.cash).toEqual({ guestFundsKes: 9_600, operatingKes: 650, tillKes: 10_250 });
    expect(s.balanced).toBe(true);
    const chart = (await get(superA, "/api/admin/finance/ledger/accounts")).body as { code: string; balanceKes: number }[];
    expect(chart.find((a) => a.code === "1000")!.balanceKes).toBe(10_250);
    expect(chart.find((a) => a.code === "2100")!.balanceKes).toBe(9_600);
    const subs = (await get(superA, "/api/admin/finance/ledger/accounts/2100/sub-accounts")).body;
    expect(subs[0]).toMatchObject({ key: `2100:${host.id}`, balanceKes: 9_600, host: { id: host.id } });
    const entries = (await get(superA, `/api/admin/finance/ledger/entries/2100:${host.id}`)).body;
    expect(entries.entries[0]).toMatchObject({ kind: "EARNINGS_RELEASED", creditKes: 9_600 });
    const csv = (await get(superA, "/api/admin/finance/export/summary.csv")).text;
    expect(csv).toContain("CribSpot revenue,Total,650");
    expect(csv).toContain("Guest funds held (not revenue),Held (1100),9600");
    expect((await get(superA, "/api/admin/finance/export/ledger.csv")).text.split("\n").length).toBeGreaterThan(5);
    expect((await get(superA, "/api/admin/finance/collections")).body[0]).toMatchObject({ status: "SUCCESS", disposition: "BOOKING", receipt: "FRRCPT0001" });
  });

  it("daily reconciliation: collected − refunded − paid out − fee revenue = change in held; the till is 1100 + 1200", async () => {
    const rec = (await get(superA, `/api/admin/finance/reconciliation?date=${todayNairobi()}`)).body;
    expect(rec).toMatchObject({ openingHeldKes: 0, collectedKes: 10_000, refundedKes: 0, paidOutKes: 0, feeRevenueKes: 400, otherTransfersKes: 0, closingHeldKes: 9_600, operatingCashKes: 650, tillKes: 10_250 });
    expect(rec.invariant.ok).toBe(true);
    expect((await get(superA, "/api/admin/finance/reconciliation?date=nope")).status).toBe(400);
  });
});
