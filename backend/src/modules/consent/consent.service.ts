// D-34 (T-044): double opt-in and unsubscribe for the newsletter and saved-search alerts
// (Kenya Data Protection Act 2019: consent is recorded, and withdrawing it is one click).
import crypto from "crypto";
import prisma from "../../utils/prisma";
import { env } from "../../config/env";
import { sendMail } from "../../utils/mailer";
import { logger } from "../../lib/logger";

export const CONFIRM_TTL_MS = 48 * 60 * 60 * 1000;

const newToken = () => crypto.randomBytes(32).toString("base64url");
export const hashToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

export function webBase() {
  return (env.WEB_URL || env.FRONTEND_URL || "https://www.cribspot.co.ke").replace(/\/+$/, "");
}
function apiBase() {
  return (env.PUBLIC_BASE_URL || "https://api.cribspot.co.ke").replace(/\/+$/, "");
}

export type ConsentKind = "newsletter" | "alert";
export const confirmUrl = (kind: ConsentKind, token: string) =>
  `${webBase()}/subscriptions/confirm?type=${kind}&token=${encodeURIComponent(token)}`;
export const unsubscribeUrl = (kind: ConsentKind, token: string) =>
  `${webBase()}/subscriptions/unsubscribe?type=${kind}&token=${encodeURIComponent(token)}`;
/** RFC 8058 one-click unsubscribe target (POST). */
export const oneClickUrl = (kind: ConsentKind, token: string) =>
  `${apiBase()}/api/${kind === "newsletter" ? "newsletter" : "alerts"}/unsubscribe?token=${encodeURIComponent(token)}`;

export function unsubscribeHeaders(kind: ConsentKind, token: string): Record<string, string> {
  return { "List-Unsubscribe": `<${oneClickUrl(kind, token)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

function sendInBackground(p: Promise<unknown>, what: string) {
  p.catch((err) => logger.warn({ what, code: (err as { code?: string })?.code }, "[consent] email not sent"));
}

function confirmEmailHtml(kind: ConsentKind, link: string) {
  const what = kind === "newsletter" ? "the CribSpot Kenya newsletter" : "CribSpot Kenya listing alerts";
  return `<p>Hello,</p><p>Please confirm that you want to receive ${what} at this address.</p>
<p><a href="${link}">Confirm my subscription</a></p>
<p>The link is valid for 48 hours. If you did not ask for this, ignore this email and nothing will be sent to you.</p>`;
}

/* ------------------------------- Newsletter ------------------------------- */

export const NEWSLETTER_INTERESTS = ["for-sale"] as const;
export type NewsletterInterest = (typeof NEWSLETTER_INTERESTS)[number];

/**
 * Always resolves the same way, whatever the state of the address (no enumeration). W5 CF-2: an optional
 * interest tag ("for-sale") is added to the address's interests (kept, never removed by a later request).
 */
export async function requestNewsletter(emailRaw: string, interest?: NewsletterInterest): Promise<void> {
  const email = emailRaw.trim().toLowerCase();
  const existing = await prisma.newsletterSubscriber.findUnique({ where: { email } });
  const interests = [...new Set([...(existing?.interests ?? []), ...(interest ? [interest] : [])])];
  if (existing?.status === "CONFIRMED") {
    // already subscribed: nothing to send; only record the new interest
    if (interests.length !== existing.interests.length) await prisma.newsletterSubscriber.update({ where: { email }, data: { interests } });
    return;
  }
  const token = newToken();
  const data = {
    status: "PENDING" as const,
    confirmTokenHash: hashToken(token),
    confirmExpiresAt: new Date(Date.now() + CONFIRM_TTL_MS),
    unsubscribedAt: null,
    interests,
  };
  await prisma.newsletterSubscriber.upsert({
    where: { email },
    update: data,
    create: { email, unsubscribeToken: newToken(), ...data },
  });
  sendInBackground(
    sendMail({
      to: email,
      subject: "Confirm your CribSpot newsletter subscription",
      html: confirmEmailHtml("newsletter", confirmUrl("newsletter", token)),
    }),
    "newsletter-confirm"
  );
}

export type ConsentResult = "CONFIRMED" | "INVALID";

export async function confirmNewsletter(token: string): Promise<ConsentResult> {
  const r = await prisma.newsletterSubscriber.updateMany({
    where: { confirmTokenHash: hashToken(token), status: "PENDING", confirmExpiresAt: { gt: new Date() } },
    data: { status: "CONFIRMED", confirmedAt: new Date(), confirmTokenHash: null, confirmExpiresAt: null },
  });
  return r.count === 1 ? "CONFIRMED" : "INVALID";
}

/** Idempotent; false only for an unknown token. */
export async function unsubscribeNewsletter(token: string): Promise<boolean> {
  const sub = await prisma.newsletterSubscriber.findUnique({ where: { unsubscribeToken: token } });
  if (!sub) return false;
  if (sub.status !== "UNSUBSCRIBED") {
    await prisma.newsletterSubscriber.update({
      where: { id: sub.id },
      data: { status: "UNSUBSCRIBED", unsubscribedAt: new Date(), confirmTokenHash: null },
    });
  }
  return true;
}

/* --------------------------------- Alerts --------------------------------- */

export type AlertCriteria = {
  location?: string | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  propertyType?: string | null;
};

export async function requestAlert(emailRaw: string, criteria: AlertCriteria, userId?: string) {
  const email = emailRaw.trim().toLowerCase();
  const token = newToken();
  const alert = await prisma.alert.create({
    data: {
      email,
      location: criteria.location ?? null,
      minPrice: criteria.minPrice ?? null,
      maxPrice: criteria.maxPrice ?? null,
      propertyType: criteria.propertyType ?? null,
      userId: userId ?? null,
      confirmTokenHash: hashToken(token),
      confirmExpiresAt: new Date(Date.now() + CONFIRM_TTL_MS),
      unsubscribeToken: newToken(),
    },
    select: { id: true, location: true, minPrice: true, maxPrice: true, propertyType: true, createdAt: true },
  });
  sendInBackground(
    sendMail({ to: email, subject: "Confirm your CribSpot listing alert", html: confirmEmailHtml("alert", confirmUrl("alert", token)) }),
    "alert-confirm"
  );
  return alert;
}

export async function confirmAlert(token: string): Promise<ConsentResult> {
  const r = await prisma.alert.updateMany({
    where: { confirmTokenHash: hashToken(token), confirmedAt: null, unsubscribedAt: null, confirmExpiresAt: { gt: new Date() } },
    data: { confirmedAt: new Date(), confirmTokenHash: null, confirmExpiresAt: null },
  });
  return r.count === 1 ? "CONFIRMED" : "INVALID";
}

export async function unsubscribeAlert(token: string): Promise<boolean> {
  const a = await prisma.alert.findUnique({ where: { unsubscribeToken: token } });
  if (!a) return false;
  if (!a.unsubscribedAt) {
    await prisma.alert.update({ where: { id: a.id }, data: { unsubscribedAt: new Date(), confirmTokenHash: null } });
  }
  return true;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

/* --------------------------- Admin location alert -------------------------- */

/**
 * T-052: an admin's message to the confirmed, not unsubscribed alerts of one location
 * (case-insensitive), one email each with that alert's unsubscribe link and header.
 */
export async function sendLocationAlert(location: string, message: string): Promise<{ recipients: number; failed: number }> {
  const alerts = await prisma.alert.findMany({
    where: { location: { equals: location.trim(), mode: "insensitive" }, confirmedAt: { not: null }, unsubscribedAt: null, unsubscribeToken: { not: null } },
    select: { email: true, unsubscribeToken: true },
  });
  const seen = new Set<string>();
  let failed = 0;
  let recipients = 0;
  for (const a of alerts) {
    const key = a.email.toLowerCase();
    if (seen.has(key) || !a.unsubscribeToken) continue;
    seen.add(key);
    recipients++;
    const html = `<p>${esc(message).replace(/\n/g, "<br>")}</p>
<p style="font-size:12px;color:#555">You receive this because you asked for listing alerts for ${esc(location)}. <a href="${unsubscribeUrl("alert", a.unsubscribeToken)}">Stop these alerts</a>.</p>`;
    try {
      await sendMail({ to: a.email, subject: `CribSpot alert: ${location}`.slice(0, 120), html, headers: unsubscribeHeaders("alert", a.unsubscribeToken) });
    } catch {
      failed++;
    }
  }
  if (failed) logger.warn({ failed, recipients }, "[alerts] some emails not sent");
  return { recipients, failed };
}

/* ------------------------------ Weekly digest ----------------------------- */


export type DigestRecipient = { email: string; kind: ConsentKind; unsubscribeToken: string };

/** Only addresses that confirmed and have not unsubscribed; one entry per address (newsletter wins). */
export async function digestRecipients(): Promise<DigestRecipient[]> {
  const [subs, alerts] = await Promise.all([
    prisma.newsletterSubscriber.findMany({ where: { status: "CONFIRMED" }, select: { email: true, unsubscribeToken: true } }),
    prisma.alert.findMany({
      where: { confirmedAt: { not: null }, unsubscribedAt: null, unsubscribeToken: { not: null } },
      select: { email: true, unsubscribeToken: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const out = new Map<string, DigestRecipient>();
  for (const s of subs) out.set(s.email.toLowerCase(), { email: s.email, kind: "newsletter", unsubscribeToken: s.unsubscribeToken });
  for (const a of alerts) {
    const key = a.email.toLowerCase();
    if (!out.has(key) && a.unsubscribeToken) out.set(key, { email: a.email, kind: "alert", unsubscribeToken: a.unsubscribeToken });
  }
  return [...out.values()];
}

/** One email per recipient (never a shared To list), each with its own unsubscribe link and header. */
export async function sendWeeklyDigest(now = new Date()): Promise<{ recipients: number; failed: number }> {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const listings = await prisma.property.findMany({
    where: { status: "PUBLISHED", publishedAt: { gte: since } },
    select: { id: true, title: true, location: true },
    orderBy: { publishedAt: "desc" },
    take: 20,
  });
  if (listings.length === 0) return { recipients: 0, failed: 0 };
  const list = listings
    .map((p) => `<li><a href="${webBase()}/properties/${encodeURIComponent(p.id)}">${esc(p.title)}</a> — ${esc(p.location)}</li>`)
    .join("");
  const recipients = await digestRecipients();
  let failed = 0;
  for (const r of recipients) {
    const html = `<h3>New rentals on CribSpot this week</h3><ul>${list}</ul>
<p style="font-size:12px;color:#555">You receive this because you subscribed. <a href="${unsubscribeUrl(r.kind, r.unsubscribeToken)}">Unsubscribe</a>.</p>`;
    try {
      await sendMail({ to: r.email, subject: "New rentals this week on CribSpot", html, headers: unsubscribeHeaders(r.kind, r.unsubscribeToken) });
    } catch {
      failed++;
    }
  }
  if (failed) logger.warn({ failed, recipients: recipients.length }, "[digest] some emails not sent");
  return { recipients: recipients.length, failed };
}
