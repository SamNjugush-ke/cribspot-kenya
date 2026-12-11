// backend/src/controllers/admin.properties.controller.ts
import { Request, Response } from "express";
import { AllowanceKind, AllowanceReleaseReason } from "@prisma/client";
import { AllowanceError, archiveInTx, release } from "../modules/allowances/allowance.service";
import { assertPublishable, ListingQualityError, qualityErrorBody, unitTypeProblems } from "../modules/properties/listingQuality";
import { uploadFilePath } from "../lib/http/uploadUrls";
import { acceptedType, IMAGE_TYPES, uploadsRoot } from "../lib/files/fileType";
import prisma from "../utils/prisma";
import { auditLog } from "../utils/audit";
import { ListingStatus } from "@prisma/client";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { serverError, logError } from "../lib/http/serverError";

const UPLOADS_ROOT = uploadsRoot();

function ensureDirSync(dir: string) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function asNonEmptyString(v: any): string | undefined {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s ? s : undefined;
}

function asNullableString(v: any): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function asInt(v: any, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.trunc(n);
}

function asBool(v: any, fallback: boolean): boolean {
  if (v === undefined || v === null) return fallback;
  if (typeof v === "boolean") return v;
  const s = String(v).toLowerCase().trim();
  if (["1", "true", "yes", "y"].includes(s)) return true;
  if (["0", "false", "no", "n"].includes(s)) return false;
  return fallback;
}

function parseListingStatus(v: any): ListingStatus | undefined {
  if (v === undefined || v === null) return undefined;
  const s = String(v).toUpperCase().trim();
  if (s === "DRAFT" || s === "PUBLISHED" || s === "UNPUBLISHED") return s as ListingStatus;
  return undefined;
}

export async function adminPatchProperty(req: Request, res: Response) {
  try {
    const id = String(req.params.id);
    const {
      title,
      location,
      description,
      status,
      featured,
      area,
      county,
      constituency,
      ward,
      units,
      images,
      amenities,
      reason,
    } = req.body ?? {};

    const data: any = {};
    const t = asNonEmptyString(title);
    if (t !== undefined) data.title = t;
    const loc = asNonEmptyString(location);
    if (loc !== undefined) data.location = loc;
    const desc = asNonEmptyString(description);
    if (desc !== undefined) data.description = desc;
    const st = parseListingStatus(status);
    if (st !== undefined) data.status = st;
    if (featured !== undefined) data.featured = asBool(featured, false);
    const a = asNullableString(area);
    if (a !== undefined) data.area = a;
    const cty = asNullableString(county);
    if (cty !== undefined) data.county = cty;
    const cons = asNullableString(constituency);
    if (cons !== undefined) data.constituency = cons;
    const w = asNullableString(ward);
    if (w !== undefined) data.ward = w;

    // W3-0b (H-028): A-46 applies to admin edits and admin publishing too. Unknown unit types are
    // refused whenever units are sent; the full rules apply when the listing is PUBLISHED after the
    // edit. Taking a listing offline (or archiving it) is always allowed.
    if (Array.isArray(units)) {
      const typeProblems = unitTypeProblems(units);
      if (typeProblems.length) return res.status(400).json(qualityErrorBody(typeProblems));
    }
    const current = await prisma.property.findUnique({ where: { id }, include: { units: true, images: true } });
    if (!current) return res.status(404).json({ message: "Property not found" });
    if ((data.status ?? current.status) === ListingStatus.PUBLISHED) {
      try {
        assertPublishable({
          title: data.title ?? current.title,
          location: data.location ?? current.location,
          description: data.description ?? current.description,
          county: data.county !== undefined ? data.county : current.county,
          constituency: data.constituency !== undefined ? data.constituency : current.constituency,
          ward: data.ward !== undefined ? data.ward : current.ward,
          units: Array.isArray(units) ? units : current.units,
          images: Array.isArray(images) ? images : current.images,
        });
      } catch (err) {
        if (err instanceof ListingQualityError) return res.status(400).json(qualityErrorBody(err.problems));
        // safe: domain error message (AllowanceError texts are written for end users)
        if (err instanceof AllowanceError) return res.status(400).json({ message: err.message, code: err.code, missing: err.missing ?? [] });
        throw err;
      }
    }

    // T-035: an admin taking a listing offline or unfeaturing it releases the allocations (reason
    // ADMIN; the allowance is not returned). Admins may publish or feature without an allowance
    // (moderation override); such listings carry no allocation.
    const updated = await prisma.$transaction(async (tx) => {
      if (data.status !== undefined && data.status !== "PUBLISHED") {
        await release(tx, id, [AllowanceKind.RENTAL_LISTING, AllowanceKind.RENTAL_FEATURED], AllowanceReleaseReason.ADMIN);
        data.featured = false;
      } else if (data.featured === false) {
        await release(tx, id, [AllowanceKind.RENTAL_FEATURED], AllowanceReleaseReason.ADMIN);
      }
      if (data.status === "PUBLISHED") data.publishedAt = new Date();
      return tx.property.update({ where: { id }, data });
    });

    if (Array.isArray(units)) {
      await prisma.unit.deleteMany({ where: { propertyId: id } });
      if (units.length) {
        const rows = units.map((u: any) => {
          const count = asInt(u?.count, 1);
          const rented = asInt(u?.rented, 0);
          return {
            propertyId: id,
            bedrooms: asInt(u?.bedrooms, 0),
            bathrooms: asInt(u?.bathrooms, 0),
            rent: asInt(u?.rent, 0),
            type: asNonEmptyString(u?.type) ?? "Unit",
            count,
            available: u?.available !== undefined && u?.available !== null ? asInt(u?.available, Math.max(count - rented, 0)) : Math.max(count - rented, 0),
            rented,
            status: asNonEmptyString(u?.status) ?? "AVAILABLE",
          };
        });
        await prisma.unit.createMany({ data: rows });
      }
    }

    if (Array.isArray(images)) {
      await prisma.image.deleteMany({ where: { propertyId: id } });
      const cleaned = images
        .map((img: any) => ({ id: img?.id ? String(img.id) : undefined, url: asNonEmptyString(img?.url) }))
        .filter((x) => !!x.url);
      if (cleaned.length) {
        await prisma.image.createMany({
          data: cleaned.map((img) => ({ propertyId: id, url: img.url as string })),
        });
      }
    }

    if (Array.isArray(amenities)) {
      await prisma.propertyAmenity.deleteMany({ where: { propertyId: id } });
      for (const raw of amenities) {
        const name = asNonEmptyString(raw);
        if (!name) continue;
        const amenity = await prisma.amenity.upsert({ where: { name }, update: {}, create: { name } });
        await prisma.propertyAmenity.create({ data: { propertyId: id, amenityId: amenity.id } });
      }
    }

    try {
      await auditLog(req, {
        action: "ADMIN_PROPERTY_UPDATED",
        targetType: "PROPERTY",
        targetId: id,
        metadata: { reason: reason || null },
      });
    } catch {}

    return res.json({ ok: true, property: updated });
  } catch (err: any) {
    logError("admin.properties.controller failed", err);
    return res.status(500).json({ message: "Failed to update property" });
  }
}

export async function adminDeleteProperty(req: Request, res: Response) {
  try {
    const id = String(req.params.id);
    const reason = String(req.body?.reason || "").trim() || null;

    const property = await prisma.property.findUnique({ where: { id }, select: { id: true, title: true } });
    if (!property) return res.status(404).json({ message: "Property not found" });

    // D-36 (T-049): archived, not deleted (photos and history kept; allowances released).
    await prisma.$transaction((tx) => archiveInTx(tx, null, id));

    try {
      await auditLog(req, {
        action: "ADMIN_PROPERTY_ARCHIVED",
        targetType: "PROPERTY",
        targetId: id,
        metadata: { title: property.title, reason },
      });
    } catch {}

    return res.json({ ok: true, message: "Property deleted" });
  } catch (err: any) {
    logError("admin.properties.controller failed", err);
    return res.status(500).json({ message: "Failed to delete property" });
  }
}

export async function adminUploadPropertyImage(req: Request, res: Response) {
  try {
    const propertyId = String(req.params.id);
    const prop = await prisma.property.findUnique({ where: { id: propertyId } });
    if (!prop) return res.status(404).json({ message: "Property not found" });

    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) return res.status(400).json({ message: "No file uploaded (field name must be 'file')" });

    // Type from the content, extension from the server (T-022).
    const type = acceptedType(file.buffer, IMAGE_TYPES);
    if (!type) return res.status(415).json({ message: "Unsupported file type. Upload a JPEG, PNG, GIF or WebP image." });
    const name = crypto.randomBytes(10).toString("hex") + type.ext;
    const dir = path.join(UPLOADS_ROOT, "properties", propertyId);
    ensureDirSync(dir);
    const abs = path.join(dir, name);
    fs.writeFileSync(abs, file.buffer);

    const publicUrl = `/uploads/properties/${propertyId}/${name}`; // T-022b: stored relative
    const created = await prisma.image.create({ data: { url: publicUrl, propertyId } });
    return res.status(201).json(created);
  } catch (err: any) {
    return serverError(res, "Failed to upload image", err);
  }
}

export async function adminRemovePropertyImage(req: Request, res: Response) {
  try {
    const propertyId = String(req.params.id);
    const imageId = String(req.params.imageId);

    const prop = await prisma.property.findUnique({ where: { id: propertyId } });
    if (!prop) return res.status(404).json({ message: "Property not found" });

    const img = await prisma.image.findUnique({ where: { id: imageId } });
    if (!img || img.propertyId !== propertyId) {
      return res.status(404).json({ message: "Image not found" });
    }

    try {
      // T-022b: relative or own-origin URL → contained file path.
      const abs = uploadFilePath(img.url, UPLOADS_ROOT);
      if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {}

    await prisma.image.delete({ where: { id: imageId } });
    return res.json({ ok: true, message: "Image removed" });
  } catch (err: any) {
    return serverError(res, "Failed to remove image", err);
  }
}
