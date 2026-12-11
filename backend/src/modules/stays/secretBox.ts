// backend/src/modules/stays/secretBox.ts — AES-256-GCM for host bank account numbers (A-49 §17.3).
// Stored form: "v1:" + base64(iv 12 | tag 16 | ciphertext). The key comes only from config.
import crypto from "crypto";
import { env } from "../../config/env";
import { DomainError } from "../../lib/http/errors";

function key(): Buffer {
  const k = env.HOST_PAYMENT_ENC_KEY ? Buffer.from(env.HOST_PAYMENT_ENC_KEY, "base64") : null;
  if (!k || k.length !== 32) throw new DomainError("ENCRYPTION_UNAVAILABLE", 503, "Bank details cannot be saved right now. Please try again later.");
  return k;
}

export function seal(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

export function open(sealed: string): string {
  if (!sealed.startsWith("v1:")) throw new Error("unknown sealed format");
  const buf = Buffer.from(sealed.slice(3), "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}
