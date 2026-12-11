// backend/src/modules/stays/notify.ts — sends the notification outbox (in-app + email) (A-49, §16.5).
//
// Sending: each PENDING row is CLAIMED with a conditional update (attempts = read value) before it is
// sent, so two runners never send the same row; it is then marked SENT. Failures are retried on the
// next run, up to 5 attempts, then FAILED. dedupeKey (unique) means a transition retried or re-run
// never creates a second row, so nothing is sent twice.
import { OutboxChannel, OutboxStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { sendMail } from "../../utils/mailer";
import { env } from "../../config/env";
import { escapeHtml } from "../../lib/html/sanitize";
import { logger } from "../../lib/logger";

export const MAX_ATTEMPTS = 5;

export async function dispatchOutbox(limit = 100) {
  const rows = await prisma.notificationOutbox.findMany({ where: { status: OutboxStatus.PENDING }, orderBy: { createdAt: "asc" }, take: limit, include: { user: { select: { email: true, name: true } } } });
  let sent = 0;
  let failed = 0;
  const base = (env.APP_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
  for (const row of rows) {
    const claim = await prisma.notificationOutbox.updateMany({ where: { id: row.id, status: OutboxStatus.PENDING, attempts: row.attempts }, data: { attempts: { increment: 1 } } });
    if (claim.count !== 1) continue; // another runner has it
    try {
      if (row.channel === OutboxChannel.IN_APP) {
        await prisma.notification.create({ data: { userId: row.userId, title: row.title, body: row.body, link: row.link } });
      } else {
        const href = row.link ? `${base}${row.link}` : base;
        await sendMail({
          to: row.user.email,
          subject: `CribSpot: ${row.title}`,
          html: `<p>Hi ${escapeHtml(row.user.name || "there")},</p><p>${escapeHtml(row.body)}</p><p><a href="${escapeHtml(href)}">Open in CribSpot</a></p>`,
        });
      }
      await prisma.notificationOutbox.update({ where: { id: row.id }, data: { status: OutboxStatus.SENT, sentAt: new Date(), lastError: null } });
      sent += 1;
    } catch (e) {
      const giveUp = row.attempts + 1 >= MAX_ATTEMPTS;
      await prisma.notificationOutbox.update({ where: { id: row.id }, data: { status: giveUp ? OutboxStatus.FAILED : OutboxStatus.PENDING, lastError: (e as Error)?.name ?? "Error" } });
      failed += 1;
      logger.warn({ err: { name: (e as Error)?.name, code: (e as { code?: string })?.code }, channel: row.channel }, "[outbox] send failed");
    }
  }
  return { sent, failed };
}
