// src/jobs/scheduler.ts
import { sendWeeklyDigest } from "../modules/consent/consent.service";
import cron from "node-cron";
import prisma from "../utils/prisma";
import { Notifications } from "../services/notification.service";
import { expireStalePayments } from "./paymentsTTL";
import { expirePackages } from "../modules/allowances/expiry.service";
import { singleRunner } from "../lib/db/advisoryLock";
import { runLedgerInvariantJob } from "../modules/ledger/ledger.service";
import { reconcileStayPayments } from "../modules/stays/stayPayment.service";
import { purgeOldEvents } from "../modules/analytics/events";
import { releaseDueEarnings } from "../modules/finance/payNowMoney.service";
import { bnbTimersTick } from "../modules/stays/timers";
import { reconcilePendingPayments } from "../modules/payments/mpesaCallback.service";


// No cron job is registered at import time (SC-17): every job below is
// registered only when startSchedulers() runs (called once from src/index.ts).
// Every job runs under a PostgreSQL advisory lock, so at most one runner executes it
// at a time even with several API instances (SC-17, T-014). Job bodies are unchanged.

// DAILY 02:00 – expire subs, auto-unpublish listings, send expirations
function registerDailySubscriptionJob() {
cron.schedule("0 2 * * *", singleRunner("job:daily-subscriptions", async () => {
  const now = new Date();

await prisma.property.updateMany({
  where: { featured: true, featuredUntil: { lt: new Date() } },
  data: { featured: false, featuredUntil: null },
});


  // Expired packages are handled per package by expirePackages() (T-040, Q-7); it also runs
  // every 15 minutes and at boot under the same "job:subscription-sweep" lock.

  // expiring soon (T-7, T-3, T-1)
  const days = [7, 3, 1];
  for (const d of days) {
    const from = new Date(now);
    const to = new Date(now);
    from.setDate(from.getDate() + d);
    to.setDate(to.getDate() + d);
    // +/- 24h window
    const expiring = await prisma.subscription.findMany({
      where: {
        isActive: true,
        expiresAt: { gte: from, lt: new Date(from.getTime() + 24 * 3600 * 1000) },
      },
      include: { user: true, plan: true },
    });
    for (const sub of expiring) {
      await Notifications.subscriptionExpiring(sub.user, sub as any, d);
    }
  }
}));
}

// WEEKLY SUN 08:00 – digest (simple example)
function registerWeeklyDigestJob() {
// D-34 (T-044): confirmed, not unsubscribed recipients only; one email each with an unsubscribe link.
cron.schedule("0 8 * * 0", singleRunner("job:weekly-digest", async () => {
  await sendWeeklyDigest();
}));
}

// EVERY 15 MIN – expire listing boosts (dormant feature, A-35)
function registerBoostExpiryJob() {
  cron.schedule("*/15 * * * *", singleRunner("job:boost-expiry", async () => {
    const now = new Date();
    const expired = await prisma.listingBoost.findMany({
      where: { status: "ACTIVE", endsAt: { lt: now } },
      select: { id: true, propertyId: true },
    });

    if (expired.length) {
      const ids = expired.map(e => e.id);
      await prisma.$transaction([
        prisma.listingBoost.updateMany({
          where: { id: { in: ids } }, data: { status: "EXPIRED" },
        }),
        prisma.property.updateMany({
          where: { id: { in: expired.map(e => e.propertyId) } },
          data: { featured: false },
        }),
      ]);
    }
  }));
}

export function startSchedulers() {
  // Registration order matches the pre-W1 behaviour (the three jobs above
  // used to register at import time, before these two).
  registerDailySubscriptionJob();
  registerWeeklyDigestJob();
  registerBoostExpiryJob();
  cron.schedule("*/10 * * * *", singleRunner("job:payments-ttl", () => expireStalePayments()));
  // Lost M-PESA callbacks: re-query PENDING payments older than 2 minutes (T-021).
  cron.schedule("*/2 * * * *", singleRunner("job:payments-reconcile", async () => {
    await reconcilePendingPayments();
    await reconcileStayPayments(); // W6: pay-now prompts too
  }));
  // Per-package expiry (T-040, §16.6 Q-7): replaces the former all-or-nothing sweep.
  cron.schedule("*/15 * * * *", singleRunner("job:subscription-sweep", () => expirePackages()));
  // BnB timers (A-49 §17.4): expiry, overdue confirmations, refund auto-confirm, completion, review
  // queue, outbox. Runs even while BnB is switched off: existing reservations keep progressing (H-032).
  cron.schedule("* * * * *", singleRunner("job:bnb-timers", () => bnbTimersTick()));
  // W6 (spec §2.5): release pay-now earnings at check-in + the release delay (not for bookings in dispute).
  cron.schedule("*/10 * * * *", singleRunner("job:earnings-release", () => releaseDueEarnings()));
  // W6 (spec §4): nightly ledger check (02:30 Nairobi) — balanced transactions, cached balances and wallets,
  // 1100 = 2000 + 2100 + 2200 + 2300 + 2400 + 2500; alerts super admins on a mismatch.
  cron.schedule("30 2 * * *", singleRunner("job:ledger-invariants", () => runLedgerInvariantJob()), { timezone: "Africa/Nairobi" });
  // W7-5 (T-124): delete first-party analytics events past analytics.eventRetentionDays (03:15 Nairobi).
  cron.schedule("15 3 * * *", singleRunner("job:analytics-retention", () => purgeOldEvents()), { timezone: "Africa/Nairobi" });
}