import { logger } from "../lib/logger";
import nodemailer, { Transporter } from "nodemailer";
import { env } from "../config/env";
import dns from "node:dns";

dns.setDefaultResultOrder("ipv4first");

const SMTP_HOST = env.SMTP_HOST;
const SMTP_PORT = Number(env.SMTP_PORT || 465);
const SMTP_USER = env.SMTP_USER;
const SMTP_PASS = env.SMTP_PASS;
const MAIL_FROM = env.MAIL_FROM || SMTP_USER || "no-reply@cribspot.co.ke";
const SMTP_DEBUG = String(env.SMTP_DEBUG || "").trim() === "1";

type MailTo = string | string[];

type Candidate = {
  host: string;
  port: number;
};

function uniqueCandidates(): Candidate[] {
  if (!SMTP_HOST) return [];

  const preferred = { host: SMTP_HOST, port: SMTP_PORT };
  const altPort = SMTP_PORT === 465 ? 587 : 465;

  const raw = [preferred, { host: SMTP_HOST, port: altPort }];
  const seen = new Set<string>();

  return raw.filter((c) => {
    const key = `${c.host}:${c.port}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function makeTransport(candidate: Candidate): Transporter {
  const secure = candidate.port === 465;

  return nodemailer.createTransport({
    host: candidate.host,
    port: candidate.port,
    secure,
    auth: SMTP_USER && SMTP_PASS ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,

    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,

    logger: SMTP_DEBUG,
    debug: SMTP_DEBUG,

    tls: {
      rejectUnauthorized: true,
      servername: candidate.host,
    },
  });
}

async function verifyCandidate(candidate: Candidate) {
  const transport = makeTransport(candidate);
  await transport.verify();
  return transport;
}

/**
 * Explicit SMTP connectivity check (H-011). Never runs at import time: it is
 * called from src/index.ts only when SMTP_VERIFY_ON_STARTUP=true. Logs carry
 * no host, user, sender or recipient (SC-11).
 */
export async function verifySmtp(): Promise<boolean> {
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    logger.warn("[MAIL] SMTP not configured (missing SMTP_HOST/SMTP_USER/SMTP_PASS).");
    return false;
  }

  for (const candidate of uniqueCandidates()) {
    try {
      const transport = await verifyCandidate(candidate);
      try {
        transport.close();
      } catch {
        // closing the verification transport is best-effort
      }
      logger.info({ port: candidate.port }, "[MAIL] SMTP ready");
      return true;
    } catch (e: any) {
      logger.error({ port: candidate.port, code: e?.code, command: e?.command }, "[MAIL] SMTP verify failed");
    }
  }
  return false;
}

export async function sendMail(opts: {
  to: MailTo;
  subject: string;
  html: string;
  from?: string;
  replyTo?: string;
  text?: string;
  /** e.g. List-Unsubscribe (T-044). */
  headers?: Record<string, string>;
}) {
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    throw new Error("SMTP not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASS.");
  }

  const from = opts.from || MAIL_FROM;
  const to = Array.isArray(opts.to) ? opts.to.filter(Boolean) : opts.to;

  let lastError: any = null;

  for (const candidate of uniqueCandidates()) {
    const transport = makeTransport(candidate);

    try {
      const info = await transport.sendMail({
        from,
        to,
        replyTo: opts.replyTo,
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
        headers: opts.headers,
      });

      logger.info(
        {
          port: candidate.port,
          messageId: info.messageId,
          accepted: Array.isArray(info.accepted) ? info.accepted.length : 0,
          rejected: Array.isArray(info.rejected) ? info.rejected.length : 0,
        },
        "[MAIL] sent"
      );

      return info;
    } catch (e: any) {
      lastError = e;

      logger.warn(
        { port: candidate.port, code: e?.code, command: e?.command, responseCode: e?.responseCode },
        "[MAIL] send attempt failed"
      );
    } finally {
      try {
        transport.close();
      } catch {}
    }
  }

  throw lastError || new Error("Mail send failed.");
}
