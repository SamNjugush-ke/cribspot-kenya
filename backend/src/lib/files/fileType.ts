// backend/src/lib/files/fileType.ts — upload content checks (T-022, R-C3).
// The file type is decided from its first bytes (magic numbers), never from the client's
// filename or Content-Type, and the stored extension is chosen by the server.
import fs from "fs";
import path from "path";
import { env } from "../../config/env";

export type DetectedType = { ext: string; mime: string };

const startsWith = (buf: Buffer, bytes: number[], offset = 0) =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

/** Recognises JPEG, PNG, GIF, WebP and PDF. Anything else (HTML, SVG, scripts, …) is null. */
export function detectFileType(buf: Buffer): DetectedType | null {
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { ext: ".jpg", mime: "image/jpeg" };
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: ".png", mime: "image/png" };
  if (buf.length >= 6 && ["GIF87a", "GIF89a"].includes(buf.subarray(0, 6).toString("ascii"))) return { ext: ".gif", mime: "image/gif" };
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { ext: ".webp", mime: "image/webp" };
  }
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { ext: ".pdf", mime: "application/pdf" }; // %PDF-
  return null;
}

export const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
export const SUPPORT_TYPES = new Set([...IMAGE_TYPES, "application/pdf"]);

/** The detected type when it is in `allowed`, else null. */
export function acceptedType(buf: Buffer, allowed: Set<string>): DetectedType | null {
  const t = detectFileType(buf);
  return t && allowed.has(t.mime) ? t : null;
}

/**
 * Resolves `candidate` and returns it only when it lies strictly inside `root`
 * (after following symlinks of the existing parts); otherwise null.
 */
export function resolveInside(root: string, candidate: string): string | null {
  if (!candidate || candidate.includes("\0")) return null;
  const rootReal = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  let resolved = path.resolve(rootReal, candidate);
  if (fs.existsSync(resolved)) resolved = fs.realpathSync(resolved);
  const rel = path.relative(rootReal, resolved);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return resolved;
}

/** Root directory of /uploads (default <cwd>/uploads, as before; UPLOADS_DIR overrides it, e.g. in tests). */
export function uploadsRoot(): string {
  return path.resolve(env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
}
