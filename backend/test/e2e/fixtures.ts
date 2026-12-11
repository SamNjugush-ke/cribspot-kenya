// Idempotent E2E fixtures for the TEST database only: one fake lister with an
// active package, one PUBLISHED and one DRAFT listing. Clearly fake data (SC-4).
import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";
import prisma from "../../src/utils/prisma";
import { assertTestDatabase } from "../support/guard";

export const E2E = {
  listerEmail: "e2e-lister@e2e.cribspot.test",
  // Throwaway password of a fake account that exists only in the _test database (SC-4).
  listerPassword: "e2e-Lister-only-in-test-db",
  renterEmail: "e2e-renter@e2e.cribspot.test",
  renterPassword: "e2e-Renter-only-in-test-db",
  planName: "E2E Test Package",
  published: { id: "e2e-published-listing", title: "E2E Published Test Listing" },
  draft: { id: "e2e-draft-listing", title: "E2E Draft Test Listing" },
  // W4-B7 BnB journeys
  adminEmail: "e2e-admin@e2e.cribspot.test",
  adminPassword: "e2e-Admin-only-in-test-db",
  renterPhone: "254700000888",
  /** CF-3 (A-54): listers publish only with a phone; revealed behind the eye. */
  listerPhone: "254700000777",
  bnbPlanName: "E2E BnB Package",
  stay: { id: "e2estaygardenfixture00001", slug: "e2e-garden-stay", title: "E2E Garden Stay" },
  // W4-B9 (U-1): one account per remaining workspace, for the navigation journey.
  superEmail: "e2e-super@e2e.cribspot.test",
  superPassword: "e2e-Super-only-in-test-db",
  editorEmail: "e2e-editor@e2e.cribspot.test",
  editorPassword: "e2e-Editor-only-in-test-db",
  // W7e (A-65): an agent, for the dashboards journey (every role's menu).
  agentEmail: "e2e-agent@e2e.cribspot.test",
  agentPassword: "e2e-Agent-only-in-test-db",
};

export async function seedE2EFixtures(): Promise<void> {
  // W5b (SC-21): every run starts from the default rules and limits (the test database is shared with the
  // backend tests and keeps settings between runs).
  const settings = await prisma.systemSetting.findFirst();
  if (settings) {
    const config = { ...((settings.config ?? {}) as Record<string, unknown>) };
    delete config.listings;
    delete config.coupons;
    delete config.payments;
    if (config.bnb && typeof config.bnb === "object") {
      const { timing: _t, policies: _p, ...bnb } = config.bnb as Record<string, unknown>;
      void _t;
      void _p;
      config.bnb = bnb;
    }
    await prisma.systemSetting.update({ where: { id: settings.id }, data: { config: config as object } });
  }
  assertTestDatabase(process.env.DATABASE_URL);

  const lister = await prisma.user.upsert({
    where: { email: E2E.listerEmail },
    update: { password: await bcrypt.hash(E2E.listerPassword, 10), isBanned: false, emailVerified: true, phone: E2E.listerPhone },
    create: {
      name: "E2E Test Lister",
      email: E2E.listerEmail,
      password: await bcrypt.hash(E2E.listerPassword, 10),
      role: "LISTER",
      emailVerified: true,
      phone: E2E.listerPhone,
    },
  });

  // A fake renter for the listing-enquiry journey (R-M25).
  await prisma.user.upsert({
    where: { email: E2E.renterEmail },
    update: { password: await bcrypt.hash(E2E.renterPassword, 10), isBanned: false, emailVerified: true, phone: E2E.renterPhone },
    create: { name: "E2E Test Renter", email: E2E.renterEmail, password: await bcrypt.hash(E2E.renterPassword, 10), role: "RENTER", emailVerified: true, phone: E2E.renterPhone },
  });

  const plan = await prisma.subscriptionPlan.upsert({
    where: { name: E2E.planName },
    update: {},
    create: { name: E2E.planName, price: 1, durationInDays: 365, totalListings: 5, featuredListings: 1 },
  });

  // Keep exactly one active, far-future subscription so the boot expiry sweep
  // never unpublishes the fixture listing.
  const far = new Date(Date.now() + 365 * 24 * 3600 * 1000);
  const existing = await prisma.subscription.findFirst({ where: { userId: lister.id, planId: plan.id } });
  if (existing) {
    // Each run starts with the same allowances (the U-2 rental journey publishes and features one listing).
    await prisma.subscription.update({ where: { id: existing.id }, data: { isActive: true, expiresAt: far, remainingListings: 4, remainingFeatured: 1 } });
  } else {
    await prisma.subscription.create({
      data: { userId: lister.id, planId: plan.id, expiresAt: far, remainingListings: 4, remainingFeatured: 1 },
    });
  }

  for (const [fx, status] of [[E2E.published, "PUBLISHED"], [E2E.draft, "DRAFT"]] as const) {
    await prisma.property.upsert({
      where: { id: fx.id },
      update: { title: fx.title, status, listerId: lister.id },
      create: {
        id: fx.id,
        title: fx.title,
        location: "Westlands, Nairobi",
        description: "Fixture listing used by the automated end-to-end tests.",
        status,
        consumedSlot: status === "PUBLISHED",
        listerId: lister.id,
        county: "Nairobi",
        area: "Westlands",
        units: {
          create: [{ bedrooms: 2, bathrooms: 1, rent: 45000, count: 1, available: 1, rented: 0, status: "AVAILABLE", type: "Apartment" }],
        },
      },
    });
  }

  await seedBnbFixtures(lister.id);
}

/**
 * W4-B7: BnB journey fixtures — a fake admin, a MIXED package for the fixture lister, one PUBLISHED stay
 * with a photo and an M-PESA Till, and no reservations on it (each run starts clean). Test database only.
 */
async function seedBnbFixtures(listerId: string): Promise<void> {
  for (const [email, password, role, name] of [
    [E2E.superEmail, E2E.superPassword, "SUPER_ADMIN", "E2E Test Super Admin"],
    [E2E.editorEmail, E2E.editorPassword, "EDITOR", "E2E Test Editor"],
    [E2E.agentEmail, E2E.agentPassword, "AGENT", "E2E Test Agent"],
  ] as const) {
    const hash = await bcrypt.hash(password, 10);
    await prisma.user.upsert({
      where: { email },
      update: { password: hash, isBanned: false, emailVerified: true, role },
      create: { name, email, password: hash, role, emailVerified: true },
    });
  }
  await prisma.user.upsert({
    where: { email: E2E.adminEmail },
    update: { password: await bcrypt.hash(E2E.adminPassword, 10), isBanned: false, emailVerified: true, role: "ADMIN" },
    create: { name: "E2E Test Admin", email: E2E.adminEmail, password: await bcrypt.hash(E2E.adminPassword, 10), role: "ADMIN", emailVerified: true },
  });
  const far = new Date(Date.now() + 365 * 24 * 3600 * 1000);
  const plan = await prisma.subscriptionPlan.upsert({
    where: { name: E2E.bnbPlanName },
    update: {},
    create: { name: E2E.bnbPlanName, price: 1, durationInDays: 365, totalListings: 0, featuredListings: 0, scope: "MIXED", stayListings: 5, stayFeatured: 1, isActive: false },
  });
  const sub = await prisma.subscription.findFirst({ where: { userId: listerId, planId: plan.id } });
  const subId = sub
    ? (await prisma.subscription.update({ where: { id: sub.id }, data: { isActive: true, expiresAt: far, remainingStayListings: 4 } })).id
    : (await prisma.subscription.create({ data: { userId: listerId, planId: plan.id, expiresAt: far, remainingListings: 0, remainingFeatured: 0, remainingStayListings: 4, remainingStayFeatured: 1 } })).id;

  const { id, slug, title } = E2E.stay;
  // Clean slate for the journeys: no reservations, calendar entries or blocks on the fixture stay.
  await prisma.stayCalendarEntry.deleteMany({ where: { listingId: id } });
  // W6: pay-now rows of those reservations go first (their FK restricts); ledger rows are append-only and stay.
  const resIds = (await prisma.reservation.findMany({ where: { listingId: id }, select: { id: true } })).map((r) => r.id);
  await prisma.refundPayout.deleteMany({ where: { reservationId: { in: resIds } } });
  await prisma.stayPayment.deleteMany({ where: { reservationId: { in: resIds } } });
  await prisma.reservation.deleteMany({ where: { listingId: id } });
  // W6: the fee schedule starts at the default (4%); an open withdrawal of the host from an earlier run is reversed.
  await prisma.feeSchedule.deleteMany({});
  const { postTransaction } = await import("../../src/modules/ledger/ledger.service");
  for (const w of await prisma.withdrawal.findMany({ where: { hostId: listerId, status: { in: ["REQUESTED", "APPROVED", "PROCESSING"] } } })) {
    await prisma.$transaction(async (tx) => {
      await tx.withdrawal.update({ where: { id: w.id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
      await postTransaction(tx, { kind: "WITHDRAWAL_CANCELLED", idempotencyKey: `withdrawal:${w.id}:reverse`, withdrawalId: w.id, lines: [{ code: "2200", hostId: listerId, debit: w.amountKes }, { code: "2100", hostId: listerId, credit: w.amountKes }] });
    });
  }
  // A usable payout method for the host (name checked, no wait), so a withdrawal can be requested.
  if (!(await prisma.hostPayoutMethod.findFirst({ where: { hostId: listerId, active: true, nameCheck: "APPROVED" } })))
    await prisma.hostPayoutMethod.create({ data: { hostId: listerId, type: "MPESA", accountName: "E2E Test Lister", mpesaPhone: "254700000111", nameCheck: "APPROVED", usableFrom: new Date(0) } });
  await prisma.user.update({ where: { id: listerId }, data: { hostSuspendedAt: null, hostSuspendedUntil: null, hostReviewFlaggedAt: null } });
  const data = {
    hostId: listerId, slug, title, status: "PUBLISHED" as const, publishedAt: new Date(), stayType: "ENTIRE_PLACE" as const, propertyType: "Cottage",
    description: "Fixture stay used by the automated end-to-end tests. Quiet garden, kitchenette and Wi-Fi.",
    bedrooms: 1, beds: 1, bathrooms: 1, maxGuests: 2, minNights: 1, maxNights: 30, nightlyPriceKes: 5000, cancellationPolicy: "MODERATE" as const,
    checkInTime: "14:00", checkOutTime: "10:00", county: "Nairobi", area: "Karen",
    exactLat: -1.3195, exactLng: 36.7076, approxLat: -1.3159, approxLng: 36.7102, estate: "Karen Estate", houseNumber: "E2E House 7", checkInDetails: "The caretaker meets you at the gate.",
  };
  await prisma.stayListing.upsert({ where: { id }, update: data, create: { id, ...data } });
  if (!(await prisma.allowanceAllocation.findFirst({ where: { stayListingId: id, kind: "STAY_LISTING", releasedAt: null } })))
    await prisma.allowanceAllocation.create({ data: { subscriptionId: subId, userId: listerId, kind: "STAY_LISTING", stayListingId: id } });

  const dir = path.join(process.env.UPLOADS_DIR || path.resolve("uploads"), "stays", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(__dirname, "../../scripts/demo/photos/demo-4.jpg"), path.join(dir, "e2e.jpg"));
  await prisma.stayPhoto.deleteMany({ where: { listingId: id } });
  await prisma.stayPhoto.create({ data: { listingId: id, url: `/uploads/stays/${id}/e2e.jpg`, position: 0, alt: title } });

  await prisma.hostPaymentMethod.deleteMany({ where: { hostId: listerId } });
  await prisma.hostPaymentMethod.create({ data: { hostId: listerId, type: "MPESA_TILL", tillNumber: "5123456", label: "E2E till", isActive: true } });
}
