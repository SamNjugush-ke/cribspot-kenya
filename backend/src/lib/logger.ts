// backend/src/lib/logger.ts — structured logging with redaction (T-011, SC-1, SC-11).
import pino, { type DestinationStream, type Logger } from "pino";
import { env } from "../config/env";
import { contextStore } from "./observability/context";

/** Keys whose values never reach the logs, at the top level and up to two levels deep. */
export const REDACTED_KEYS = [
  "authorization",
  "password",
  "token",
  "phone",
  "msisdn",
  "PhoneNumber",
  "MpesaReceiptNumber",
  "receipt",
  "transactionCode",
  "email",
  // W7-4 (T-123): payout and payment-method details
  "accountNumber",
  "mpesaPhone",
  "phoneNumber",
  "idempotencyKey",
];

export const REDACT_PATHS = [
  ...REDACTED_KEYS,
  ...REDACTED_KEYS.map((k) => `*.${k}`),
  ...REDACTED_KEYS.map((k) => `*.*.${k}`),
];

export function createLogger(destination?: DestinationStream): Logger {
  const options = {
    level: env.NODE_ENV === "test" ? "silent" : env.NODE_ENV === "production" ? "info" : "debug",
    base: undefined, // no pid/hostname noise
    redact: { paths: REDACT_PATHS, censor: "[Redacted]" },
    // W7-4 (T-123): every line written inside a request or job carries its id.
    mixin: () => {
      const ctx = contextStore.getStore();
      return ctx ? { requestId: ctx.requestId, ...(ctx.job ? { job: ctx.job } : {}) } : {};
    },
  };
  return destination ? pino(options, destination) : pino(options);
}

export const logger = createLogger();
