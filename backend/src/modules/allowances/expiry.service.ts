// backend/src/modules/allowances/expiry.service.ts — per-package expiry (T-040, §16.6 Q-7, Q-10, A-29).
//
// When a package expires, each listing or feature it covers is first MOVED to spare allowance of
// the same kind in the lister's other active packages (soonest-expiring first; this uses that
// spare allowance). Whatever cannot be moved is unpublished or unfeatured, OLDEST-PUBLISHED FIRST:
// the most recently published listings are tried first, so they are the ones that keep the spare
// allowance. Drafts are never touched. Each lister gets one notification per run (in-app + email).
// Re-running is harmless: expired packages are already inactive, so nothing happens twice.
// Single-runner via the job lock (T-014).
import { AllowanceKind, AllowanceReleaseReason, ListingStatus, PlanScope } from "@prisma/client";
import prisma from "../../utils/prisma";
import { sendMail } from "../../utils/mailer";
import { env } from "../../config/env";
import { logger } from "../../lib/logger";
import { escapeHtml } from "../../lib/html/sanitize";
import { allocate, AllowanceError, isStayKind, release, releaseStay } from "./allowance.service";

export type ExpirySummary = {
  packagesExpired: number;
  moved: number;
  unpublished: number;
  unfeatured: number;
  uncoveredUnpublished: number;
  listersNotified: number;
};

type ListerOutcome = { unpublished: string[]; unfeatured: string[]; moved: number };

export async function expirePackages(now: Date = new Date()): Promise<ExpirySummary> {
  const summary: ExpirySummary = { packagesExpired: 0, moved: 0, unpublished: 0, unfeatured: 0, uncoveredUnpublished: 0, listersNotified: 0 };

  const due = await prisma.subscription.findMany({ where: { isActive: true, expiresAt: { lte: now } }, select: { userId: true } });
  const listerIds = [...new Set(due.map((d) => d.userId))];
  const outcomes = new Map<string, ListerOutcome>();

  for (const userId of listerIds) {
    const outcome = await prisma.$transaction(async (tx) => {
      const out: ListerOutcome = { unpublished: [], unfeatured: [], moved: 0 };
      // Claim the lister's due packages (conditional: a concurrent run claims nothing).
      const expiring = await tx.subscription.findMany({ where: { userId, isActive: true, expiresAt: { lte: now } }, select: { id: true } });
      const { count } = await tx.subscription.updateMany({
        where: { id: { in: expiring.map((e) => e.id) }, isActive: true },
        data: { isActive: false },
      });
      if (count === 0) return null;
      summary.packagesExpired += count;

      const allocations = await tx.allowanceAllocation.findMany({
        where: { subscriptionId: { in: expiring.map((e) => e.id) }, releasedAt: null, OR: [{ propertyId: { not: null } }, { stayListingId: { not: null } }] },
        include: {
          property: { select: { id: true, title: true, status: true, publishedAt: true, createdAt: true } },
          stayListing: { select: { id: true, title: true, status: true, publishedAt: true, createdAt: true } },
        },
      });
      const listingOf = (a: (typeof allocations)[number]) => (a.property ?? a.stayListing)!;
      // Listing allowances before featured ones; within a kind, most recently published first.
      const order = (k: AllowanceKind) => (k === AllowanceKind.RENTAL_LISTING || k === AllowanceKind.STAY_LISTING ? 0 : 1);
      const when = (a: (typeof allocations)[number]) => (listingOf(a).publishedAt ?? listingOf(a).createdAt ?? new Date(0)).getTime();
      allocations.sort((a, b) => order(a.kind) - order(b.kind) || when(b) - when(a));

      const unpublishedIds = new Set<string>();
      for (const a of allocations) {
        const p = listingOf(a);
        const stay = isStayKind(a.kind);
        const releaseKinds = (kinds: AllowanceKind[], reason: AllowanceReleaseReason) => (stay ? releaseStay(tx, p.id, kinds, reason) : release(tx, p.id, kinds, reason));
        if (unpublishedIds.has(p.id)) {
          // Its listing could not be kept: the feature ends with it (Q-8).
          await releaseKinds([a.kind], AllowanceReleaseReason.EXPIRED);
          continue;
        }
        await tx.allowanceAllocation.update({ where: { id: a.id }, data: { releasedAt: now, releaseReason: AllowanceReleaseReason.MOVED } });
        try {
          await allocate(tx, userId, p.id, a.kind);
          out.moved += 1;
        } catch (e) {
          if (!(e instanceof AllowanceError)) throw e;
          await tx.allowanceAllocation.update({ where: { id: a.id }, data: { releaseReason: AllowanceReleaseReason.EXPIRED } });
          if (a.kind === AllowanceKind.RENTAL_LISTING || a.kind === AllowanceKind.STAY_LISTING) {
            await releaseKinds([stay ? AllowanceKind.STAY_FEATURED : AllowanceKind.RENTAL_FEATURED], AllowanceReleaseReason.EXPIRED);
            if (stay) await tx.stayListing.update({ where: { id: p.id }, data: { status: "UNPUBLISHED", featured: false } });
            else await tx.property.update({ where: { id: p.id }, data: { status: ListingStatus.UNPUBLISHED, featured: false, consumedSlot: false } });
            unpublishedIds.add(p.id);
            out.unpublished.push(p.title);
          } else {
            if (stay) await tx.stayListing.update({ where: { id: p.id }, data: { featured: false } });
            else await tx.property.update({ where: { id: p.id }, data: { featured: false } });
            out.unfeatured.push(p.title);
          }
        }
      }
      return out;
    });
    if (outcome) {
      outcomes.set(userId, outcome);
      summary.moved += outcome.moved;
      summary.unpublished += outcome.unpublished.length;
      summary.unfeatured += outcome.unfeatured.length;
    }
  }

  // A-29: published listings with no allowance behind them (e.g. from before the ledger) are
  // unpublished once their lister has no active rental package. Admin-published listings of a
  // lister who still has a package are left alone.
  const uncovered = await prisma.property.findMany({
    where: {
      status: ListingStatus.PUBLISHED,
      allocations: { none: { kind: AllowanceKind.RENTAL_LISTING, releasedAt: null } },
      lister: { subscriptions: { none: { isActive: true, expiresAt: { gt: now }, plan: { scope: { in: [PlanScope.RENTAL, PlanScope.MIXED] } } } } },
    },
    select: { id: true, title: true, listerId: true },
  });
  for (const p of uncovered) {
    const { count } = await prisma.property.updateMany({
      where: { id: p.id, status: ListingStatus.PUBLISHED },
      data: { status: ListingStatus.UNPUBLISHED, featured: false, consumedSlot: false },
    });
    if (!count) continue;
    summary.uncoveredUnpublished += 1;
    const o = outcomes.get(p.listerId) ?? { unpublished: [], unfeatured: [], moved: 0 };
    o.unpublished.push(p.title);
    outcomes.set(p.listerId, o);
  }

  for (const [userId, o] of outcomes) {
    if (o.unpublished.length || o.unfeatured.length || o.moved) {
      await notifyLister(userId, o);
      summary.listersNotified += 1;
    }
  }
  if (summary.packagesExpired || summary.uncoveredUnpublished) logger.info(summary, "[packages] expiry run");
  return summary;
}

/** One in-app notification and one email per lister per run (Q-10). Email failures are logged only. */
async function notifyLister(userId: string, o: ListerOutcome) {
  const parts: string[] = [];
  if (o.unpublished.length) parts.push(`Unpublished: ${o.unpublished.join(", ")}.`);
  if (o.unfeatured.length) parts.push(`No longer featured: ${o.unfeatured.join(", ")}.`);
  if (o.moved) parts.push(`${o.moved} listing allowance(s) moved to your other active packages.`);
  const body = `A package of yours has expired. ${parts.join(" ")}`.slice(0, 2000);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
  await prisma.notification.create({ data: { userId, title: "Package expired", body, link: "/dashboard/lister/billing" } });
  if (!user) return;
  const base = (env.APP_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
  const list = (title: string, items: string[]) =>
    items.length ? `<p><b>${title}</b></p><ul>${items.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>` : "";
  void sendMail({
    to: user.email,
    subject: "Your CribSpot package has expired",
    html:
      `<p>Hi ${escapeHtml(user.name || "there")},</p><p>A package of yours has expired.</p>` +
      list("Unpublished listings", o.unpublished) +
      list("Listings no longer featured", o.unfeatured) +
      (o.moved ? `<p>${o.moved} listing allowance(s) were moved to your other active packages.</p>` : "") +
      `<p>Buy or extend a package, then choose which listings to publish again: <a href="${base}/dashboard/lister/billing">Billing</a></p>`,
  }).catch((err: unknown) => logger.warn({ err: err instanceof Error ? err.message : "send failed" }, "[packages] expiry email not sent"));
}
