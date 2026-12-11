//backend/src/routes/upload.routes.ts
// CMS media endpoints (mounted at /api/upload and /api/uploads). Locked down in W1-13 (T-022, R-C3):
//  - editors only (EDITOR, ADMIN, SUPER_ADMIN) for listing, uploading and deleting;
//  - `dir` is an allow-list (blog, misc): no path is ever built from client input;
//  - the file type comes from the content (magic bytes), the extension and name from the server;
//  - delete only removes a file strictly inside the CMS folders (realpath containment).
// URLs and response shapes are unchanged (SC-9).
import express, { type Response } from "express";
import { acceptedType, IMAGE_TYPES, resolveInside, uploadsRoot } from "../lib/files/fileType";
import multer from "multer";
import path from "path";
import fs from "fs";
import { promises as fsp } from "fs";
import crypto from "crypto";
import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";
import { requireRole } from "../middlewares/requireRole";
import { logger } from "../lib/logger";

const router = express.Router();

/* -------------------- Config -------------------- */
// T-022b (R-M24): URLs are relative; the web app resolves them against the API origin.
const PUBLIC_BASE = "";
const UPLOADS_ROOT = uploadsRoot();
const MISC_DIR = path.join(UPLOADS_ROOT, "misc");
const BLOG_DIR = path.join(UPLOADS_ROOT, "blogs");

/** The only folders the CMS media endpoints may read, write or delete in. */
const CMS_DIRS: Record<string, string> = { blog: BLOG_DIR, misc: MISC_DIR };

/** Editors and admins only. */
const cmsOnly = [verifyToken, requireAuth, requireRole(["EDITOR", "ADMIN", "SUPER_ADMIN"])];

// Ensure base directories exist
function ensureDirSync(dir: string) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}
ensureDirSync(UPLOADS_ROOT);
ensureDirSync(MISC_DIR);
ensureDirSync(BLOG_DIR);

/* -------------------- Multer -------------------- */
const uploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }, // 5MB, one file
});

function cmsDir(raw: unknown): string | null {
  const dir = String(raw ?? "blog");
  return Object.prototype.hasOwnProperty.call(CMS_DIRS, dir) ? CMS_DIRS[dir] : null;
}

const UNSUPPORTED = "Unsupported file type. Upload a JPEG, PNG, GIF or WebP image.";

/** Writes an image whose type is verified from its content; returns null after answering 415. */
function writeImage(file: Express.Multer.File, targetDir: string, res: Response) {
  const type = acceptedType(file.buffer, IMAGE_TYPES);
  if (!type) {
    res.status(415).json({ message: UNSUPPORTED });
    return null;
  }
  ensureDirSync(targetDir);
  const name = `${crypto.randomBytes(10).toString("hex")}${type.ext}`;
  fs.writeFileSync(path.join(targetDir, name), file.buffer);
  return { name, mime: type.mime };
}

/* -------------------- Routes -------------------- */

/**
 * GET /api/uploads?dir=blog&q=...
 * Returns { files: [{ url, path, filename, size, createdAt }] }
 */
router.get("/", ...cmsOnly, async (req, res) => {
  try {
    const target = cmsDir(req.query.dir);
    if (!target) return res.status(400).json({ message: "Invalid dir. Use blog or misc." });
    const q = String(req.query.q || "").toLowerCase();

    ensureDirSync(target);

    const files = (await fsp.readdir(target, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name);
    const filtered = q ? files.filter((f) => f.toLowerCase().includes(q)) : files;

    const out = await Promise.all(
      filtered.map(async (filename) => {
        const abs = path.join(target, filename);
        const st = await fsp.stat(abs);
        const rel = path.relative(UPLOADS_ROOT, abs).replace(/\\/g, "/"); // windows-safe
        const url = `${PUBLIC_BASE}/uploads/${rel}`;
        return {
          url,
          path: abs, // server path used for delete
          filename,
          size: st.size,
          createdAt: st.birthtime?.toISOString?.() || undefined,
        };
      })
    );

    return res.json({ files: out });
  } catch (e) {
    return res.status(500).json({ message: "Failed to list uploads" });
  }
});

/**
 * POST /api/uploads?dir=blog  (FormData file)
 * Returns { url, filename, size, mimeType }
 */
router.post("/", ...cmsOnly, uploader.single("file"), async (req, res) => {
  try {
    const target = cmsDir(req.query.dir);
    if (!target) return res.status(400).json({ message: "Invalid dir. Use blog or misc." });
    const file = req.file as Express.Multer.File | undefined;
    if (!file) {
      return res.status(400).json({ message: "No file uploaded. Use field name 'file'." });
    }

    const saved = writeImage(file, target, res);
    if (!saved) return;

    const rel = path.relative(UPLOADS_ROOT, path.join(target, saved.name)).replace(/\\/g, "/");
    const url = `${PUBLIC_BASE}/uploads/${rel}`;

    return res.status(201).json({
      url,
      filename: saved.name,
      size: file.size,
      mimeType: saved.mime,
    });
  } catch (e) {
    return res.status(500).json({ message: "Upload failed" });
  }
});

/**
 * DELETE /api/uploads?path=<absolute-path>
 * Only a file strictly inside the CMS folders (blogs, misc) can be deleted.
 */
router.delete("/", ...cmsOnly, async (req, res) => {
  try {
    const p = String(req.query.path || "");
    if (!p) return res.status(400).json({ message: "Missing path" });

    // The path must resolve (symlinks followed) strictly inside one of the CMS folders.
    const resolved = Object.values(CMS_DIRS)
      .map((dir) => resolveInside(dir, p))
      .find((r): r is string => r !== null);
    if (!resolved) return res.status(400).json({ message: "Invalid path" });

    const st = await fsp.stat(resolved).catch(() => null);
    if (!st || !st.isFile()) return res.status(404).json({ message: "File not found" });

    await fsp.unlink(resolved);
    logger.info({ userId: req.user?.id, file: path.relative(UPLOADS_ROOT, resolved) }, "[uploads] CMS file deleted");
    return res.json({ message: "Deleted" });
  } catch (e) {
    return res.status(500).json({ message: "Delete failed" });
  }
});

/**
 * POST /api/uploads/image (misc)
 */
router.post("/image", ...cmsOnly, uploader.single("file"), async (req, res) => {
  try {
    const file = req.file as Express.Multer.File | undefined;
    if (!file) {
      return res.status(400).json({ message: "No file uploaded. Use field name 'file'." });
    }

    const saved = writeImage(file, MISC_DIR, res);
    if (!saved) return;

    const url = `${PUBLIC_BASE}/uploads/misc/${saved.name}`;
    return res.status(201).json({
      message: "Uploaded",
      url,
      filename: saved.name,
      size: file.size,
      mimeType: saved.mime,
    });
  } catch (err) {
    logger.error({ err }, "[uploads] image upload failed");
    return res.status(500).json({ message: "Upload failed" });
  }
});

/**
 * GET /api/uploads/misc
 */
router.get("/misc", ...cmsOnly, (_req, res) => {
  try {
    ensureDirSync(MISC_DIR);
    const files = fs.readdirSync(MISC_DIR, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name);
    const urls = files.map((f) => `${PUBLIC_BASE}/uploads/misc/${f}`);
    res.json({ count: files.length, files: urls });
  } catch (err) {
    res.status(500).json({ message: "Failed to list uploads" });
  }
});

/**
 * POST /api/uploads/editor-image
 * Editor.js compatible
 */
router.post("/editor-image", ...cmsOnly, uploader.single("file"), async (req, res) => {
  try {
    const file = req.file as Express.Multer.File | undefined;
    if (!file) return res.status(400).json({ success: 0, message: "No file" });

    const type = acceptedType(file.buffer, IMAGE_TYPES);
    if (!type) return res.status(415).json({ success: 0, message: UNSUPPORTED });

    await fsp.mkdir(UPLOADS_ROOT, { recursive: true });
    const name = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${type.ext}`;
    await fsp.writeFile(path.join(UPLOADS_ROOT, name), file.buffer);

    const url = `${PUBLIC_BASE}/uploads/${name}`;
    res.json({ success: 1, file: { url } });
  } catch (e) {
    logger.error({ err: e }, "[uploads] editor-image upload failed");
    res.status(500).json({ success: 0, message: "Upload failed" });
  }
});

/**
 * POST /api/uploads/blog-image
 * Save blog featured image in /uploads/blogs
 */
router.post("/blog-image", ...cmsOnly, uploader.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "No file uploaded" });
    }
    const saved = writeImage(req.file, BLOG_DIR, res);
    if (!saved) return;

    const url = `${PUBLIC_BASE}/uploads/blogs/${saved.name}`;
    return res.status(201).json({
      url,
      filename: saved.name,
      size: req.file.size,
      mimeType: saved.mime,
    });
  } catch (err) {
    logger.error({ err }, "[uploads] blog image upload failed");
    return res.status(500).json({ message: "Failed to upload blog image" });
  }
});

export default router;
