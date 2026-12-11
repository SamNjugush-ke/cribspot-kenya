// backend/src/controllers/property.controller.ts
import { Request, Response } from "express";
import { uploadFilePath } from "../lib/http/uploadUrls";
import { canSeePrivate, FULL_LISTER_SELECT, isListingAdmin, PUBLIC_LISTER_SELECT, withPublicLister } from "../modules/properties/propertyViews";
import { leadsFor, revealContact } from "../modules/properties/contactReveal.service";
import { DomainError } from "../lib/http/errors";
import type { NextFunction } from "express";
import { acceptedType, IMAGE_TYPES, uploadsRoot } from "../lib/files/fileType";
import prisma from "../utils/prisma";
import { getActiveSubscription, getPublishedCount } from "../utils/subscriptionUtils";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { AllowanceError, archiveInTx, featureInTx, publishInTx, unfeatureInTx, unpublishInTx } from "../modules/allowances/allowance.service";
import { ListingStatus } from "@prisma/client";
import { serverError } from "../lib/http/serverError";
import { assertListerHasPhone, assertPublishable, ListingQualityError, qualityErrorBody, unitTypeProblems } from "../modules/properties/listingQuality";
import { pageOf, setTotal } from "../lib/http/paging";

/** Helpers */
const UPLOADS_ROOT = uploadsRoot();

function ensureDirSync(dir: string) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function parseAmenityNames(input?: string | string[] | null): string[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input
      .flatMap((s) => s.split(","))
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return String(input)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function normStr(v: any): string {
  return typeof v === "string" ? v.trim() : String(v ?? "").trim();
}

/* =========================
   LIST / FILTER
   ========================= */

// GET /api/properties
export const getAllProperties = async (req: Request, res: Response) => {
  try {
    const {
      location,
      area,
      minPrice,
      maxPrice,
      bedrooms,
      type,
      featured,
      status,
      county,
      constituency,
      ward,
      amenities,
      page,
      limit,
    } = req.query;

    const pageNum = Math.max(1, Number(page) || 1);
    const take = Math.max(1, Math.min(50, Number(limit) || 12));
    const skip = (pageNum - 1) * take;

    const amenityNames = parseAmenityNames(amenities as any);

    // T-033 (R-H2): the public sees PUBLISHED listings only; listing admins (APPROVE_LISTINGS or
    // SUPER_ADMIN, DB-checked) may filter by any status (ALL / none => no status filter).
    const admin = await isListingAdmin(req);
    const where: any = {
      location: location ? { contains: String(location), mode: "insensitive" } : undefined,
      status: admin
        ? status !== undefined && String(status) !== "ALL" ? String(status) : undefined
        : "PUBLISHED",
      featured: featured !== undefined ? String(featured) === "true" : undefined,
      county: county ? String(county) : undefined,
      constituency: constituency ? String(constituency) : undefined,
      ward: ward ? String(ward) : undefined,
    };

    // ✅ Area filter (free-text search). Back-compat: fallback to location if area is null on older rows.
    if (area && String(area).trim()) {
      const q = String(area).trim();
      where.AND = where.AND || [];
      where.AND.push({
        OR: [
          { area: { contains: q, mode: "insensitive" } },
          { location: { contains: q, mode: "insensitive" } },
        ],
      });
    }

    const hasUnitFilters = minPrice || maxPrice || bedrooms || type;
    if (hasUnitFilters) {
      where.units = {
        some: {
          rent: {
            gte: minPrice ? Number(minPrice) : undefined,
            lte: maxPrice ? Number(maxPrice) : undefined,
          },
          bedrooms: bedrooms ? Number(bedrooms) : undefined,
          type: type ? String(type) : undefined,
        },
      };
    }

    if (amenityNames.length > 0) {
      where.AND = where.AND || [];
      for (const name of amenityNames) {
        where.AND.push({
          amenities: {
            some: {
              amenity: { name: { equals: name, mode: "insensitive" } },
            },
          },
        });
      }
    }

    const [items, total] = await Promise.all([
      prisma.property.findMany({
        where,
        include: {
          units: true,
          images: true,
          amenities: { include: { amenity: true } },
          lister: { select: admin ? FULL_LISTER_SELECT : PUBLIC_LISTER_SELECT },
        },
        orderBy: { createdAt: "desc" },
        take,
        skip,
      }),
      prisma.property.count({ where }),
    ]);

    res.json({
      items,
      total,
      page: pageNum,
      limit: take,
      pages: Math.ceil(total / take),
    });
  } catch (err) {
    serverError(res, "Filter fetch failed", err);
  }
};

// GET /api/properties/areas?q=sec&county=Kiambu&constituency=Thika&limit=10
export const getAreaSuggestions = async (req: Request, res: Response) => {
  try {
    const q = normStr(req.query.q);
    const county = normStr(req.query.county);
    const constituency = normStr(req.query.constituency);
    const take = Math.max(1, Math.min(20, Number(req.query.limit) || 10));

    if (!q) return res.json({ items: [] });

    const where: any = {
      status: "PUBLISHED",
      ...(county ? { county } : {}),
      ...(constituency ? { constituency } : {}),
      AND: [
        {
          OR: [
            { area: { contains: q, mode: "insensitive" } },
            { location: { contains: q, mode: "insensitive" } },
          ],
        },
      ],
    };

    const rows = await prisma.property.findMany({
      where,
      select: {
        area: true,
        location: true,
        county: true,
        constituency: true,
        ward: true,
        createdAt: true,
      },
      // note: distinct works well here to avoid spam; we include ward/county/constituency context
      distinct: ["area", "county", "constituency", "ward"],
      take,
      orderBy: [{ createdAt: "desc" }],
    });

    const items = rows
      .map((r) => {
        const areaValue = normStr(r.area || r.location);
        if (!areaValue) return null;

        const c = normStr(r.county);
        const k = normStr(r.constituency);
        const w = normStr(r.ward);

        const extra = [c || null, k || null, w || null].filter(Boolean).join(", ");
        return {
          area: areaValue,
          county: c,
          constituency: k,
          ward: w,
          label: extra ? `${areaValue}, ${extra}` : areaValue,
        };
      })
      .filter(Boolean);

    res.json({ items });
  } catch (err) {
    serverError(res, "Failed to fetch area suggestions", err);
  }
};

// GET /api/properties/:id/details
export const getPropertyDetails = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const property = await prisma.property.findUnique({
      where: { id },
      include: {
        units: true,
        images: true,
        amenities: { include: { amenity: true } },
        lister: { select: FULL_LISTER_SELECT },
      },
    });
    if (!property) return res.status(404).json({ error: "Property not found" });
    // D-36: an archived listing is gone for everyone but listing admins.
    if (property.status === "ARCHIVED" && !(await isListingAdmin(req))) return res.status(404).json({ error: "Property not found" });
    // T-033: the owner and listing admins see every status and the full lister; the public sees
    // PUBLISHED listings only, with the lister's public fields.
    if (await canSeePrivate(req, property.listerId)) return res.json(property);
    if (property.status !== "PUBLISHED") return res.status(404).json({ error: "Property not found" });
    res.json(withPublicLister(property));
  } catch (err) {
    serverError(res, "Failed to fetch property details", err, "error");
  }
};

export const getPropertyById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const property = await prisma.property.findUnique({
      where: { id },
      include: {
        units: true,
        images: true,
        amenities: { include: { amenity: true } },
        lister: { select: FULL_LISTER_SELECT },
      },
    });
    if (!property) return res.status(404).json({ error: "Property not found" });
    // D-36: an archived listing is gone for everyone but listing admins.
    if (property.status === "ARCHIVED" && !(await isListingAdmin(req))) return res.status(404).json({ error: "Property not found" });
    // T-033: the owner and listing admins see every status and the full lister; the public sees
    // PUBLISHED listings only, with the lister's public fields.
    if (await canSeePrivate(req, property.listerId)) return res.json(property);
    if (property.status !== "PUBLISHED") return res.status(404).json({ error: "Property not found" });
    res.json(withPublicLister(property));
  } catch (err) {
    serverError(res, "Failed to fetch property", err, "error");
  }
};

export const getSimilarProperties = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const base = await prisma.property.findUnique({
      where: { id },
      include: { units: true },
    });
    if (!base || (base.status !== "PUBLISHED" && !(await canSeePrivate(req, base.listerId)))) {
      return res.status(404).json({ message: "Base property not found" });
    }

    const county = base.county as string | undefined;
    const unitType = base.units?.[0]?.type;

    const where: any = { id: { not: id }, status: "PUBLISHED" };
    if (county) where.county = county;
    else if (base.location) where.location = { contains: base.location, mode: "insensitive" };
    if (unitType) where.units = { some: { type: unitType } };

    const similar = await prisma.property.findMany({
      where,
      include: {
        units: true,
        images: true,
        amenities: { include: { amenity: true } },
        lister: { select: PUBLIC_LISTER_SELECT },
      },
      orderBy: { createdAt: "desc" },
      take: 8,
    });

    res.json(similar);
  } catch (err) {
    serverError(res, "Failed to load similar properties", err);
  }
};

// GET /api/properties/stats/constituencies?county=Kiambu
export const getPropertyStatsByConstituency = async (req: Request, res: Response) => {
  try {
    const { county } = req.query;
    if (!county) {
      return res.status(400).json({ message: "County is required" });
    }

    const grouped = await prisma.property.groupBy({
      by: ["constituency"],
      where: {
        status: "PUBLISHED",
        county: String(county),
      },
      _count: { id: true },
    });

    const result = grouped
      .map((g) => ({
        name: g.constituency ?? "Unknown",
        count: g._count.id,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    res.json(result);
  } catch (err) {
    serverError(res, "Failed to compute stats by constituency", err);
  }
};

/* =========================
   CREATE / UPDATE / DELETE
   ========================= */

export const createProperty = async (req: Request, res: Response) => {
  try {
    const listerId = req.user?.id;
    if (!listerId) return res.status(401).json({ message: "Unauthorized" });

    const { title, location, description, county, constituency, ward, area, units, images, publishNow } = req.body;

    const shouldPublish = publishNow === true;

    // T-058: an unknown unit type is never stored; a listing published at once meets every rule.
    const typeProblems = unitTypeProblems(Array.isArray(units) ? units : []);
    if (typeProblems.length) return res.status(400).json(qualityErrorBody(typeProblems));

    if (shouldPublish) {
      try {
        await assertListerHasPhone(prisma, listerId); // CF-3 (A-54)
        assertPublishable({
          title,
          location,
          description,
          county,
          constituency,
          ward,
          units: Array.isArray(units) ? units : [],
          images: Array.isArray(images) ? images : [],
        });
      } catch (err) {
        return allowanceErrorResponse(res, err, "Listing is incomplete for publish");
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const finalArea =
        normStr(area) ? normStr(area) : normStr(location) ? normStr(location) : null;

      // Create first (DRAFT or PUBLISHED), but only "consumeSlot" if we successfully charge quota
      const created = await tx.property.create({
        data: {
          title: title ?? "",
          location: location ?? "",
          description: description ?? "",
          county: county ?? null,
          constituency: constituency ?? null,
          ward: ward ?? null,
          area: finalArea,
          listerId,
          status: "DRAFT",
          consumedSlot: false,
          units: Array.isArray(units) && units.length ? { create: units } : undefined,
          images: Array.isArray(images) && images.length ? { create: images } : undefined,
        },
        include: { units: true, images: true },
      });

      // T-035: publishing at once uses one listing allowance through the ledger.
      if (shouldPublish) await publishInTx(tx, listerId, created.id);
      const quota = null;

      const final = await tx.property.findUnique({
        where: { id: created.id },
        include: { units: true, images: true },
      });

      return { property: final, quota };
    });

    return res.status(201).json(result);
  } catch (err: any) {
    return allowanceErrorResponse(res, err, "Failed to create property");
  }
};

export const updateProperty = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { title, location, description, units, amenities, county, constituency, ward, area } = req.body;

    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const property = await prisma.property.findUnique({
      where: { id },
      include: { amenities: true, units: true, images: true },
    });
    if (!property || property.status === "ARCHIVED") return res.status(404).json({ message: "Property not found" });

    if (property.listerId !== userId) return res.status(403).json({ message: "Not your listing" });

    // T-058 (A-46): unknown unit types are rejected on every edit; a live listing must still meet
    // every rule after the edit. Checked before anything is written.
    if (Array.isArray(units)) {
      const typeProblems = unitTypeProblems(units);
      if (typeProblems.length) return res.status(400).json(qualityErrorBody(typeProblems));
    }
    if (property.status === "PUBLISHED") {
      const pick = <T,>(v: T | undefined, cur: T) => (v === undefined ? cur : v);
      try {
        assertPublishable({
          title: pick(title, property.title),
          location: pick(location, property.location),
          description: pick(description, property.description),
          county: pick(county, property.county),
          constituency: pick(constituency, property.constituency),
          ward: pick(ward, property.ward),
          units: Array.isArray(units) ? units : property.units,
          images: property.images,
        });
      } catch (err) {
        return allowanceErrorResponse(res, err, "Update failed");
      }
    }

    let amenityOps: any = undefined;
    if (amenities !== undefined) {
      const amenityNames = parseAmenityNames(amenities);
      const found = amenityNames.length
        ? await prisma.amenity.findMany({ where: { name: { in: amenityNames, mode: "insensitive" } } })
        : [];

      await prisma.propertyAmenity.deleteMany({ where: { propertyId: id } });
      if (found.length > 0) {
        amenityOps = { create: found.map((a) => ({ amenityId: a.id })) };
      }
    }

    const nextArea =
      area !== undefined ? (normStr(area) ? normStr(area) : null) : location !== undefined ? normStr(location) : undefined;

    await prisma.property.update({
      where: { id },
      data: {
        title,
        location,
        description,
        county,
        constituency,
        ward,
        area: nextArea,
        amenities: amenityOps,
      },
    });

    if (Array.isArray(units)) {
      await prisma.unit.deleteMany({ where: { propertyId: id } });
      if (units.length > 0) {
        await prisma.unit.createMany({
          data: units.map((u: any) => ({
            propertyId: id,
            bedrooms: Math.max(0, Number(u.bedrooms) || 0),
            bathrooms: Math.max(0, Number(u.bathrooms) || 0),
            rent: Math.max(0, Number(u.rent) || 0),
            available: Math.max(0, Number(u.available) || 0),
            type: String(u.type || "Apartment"),
            count: Math.max(1, Number(u.count) || Number(u.available) || 1),
            rented: Math.max(0, Number(u.rented) || 0),
            status: String(u.status || "AVAILABLE"),
          })),
        });
      }
    }

    const final = await prisma.property.findUnique({
      where: { id },
      include: {
        units: true,
        images: true,
        amenities: { include: { amenity: true } },
      },
    });

    res.json(final);
  } catch (err) {
    serverError(res, "Update failed", err);
  }
};

// DELETE /api/properties/:id
export const deleteProperty = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const prop = await prisma.property.findUnique({
      where: { id },
      include: { images: true },
    });
    if (!prop) return res.status(404).json({ message: "Property not found" });
    if (prop.listerId !== userId) return res.status(403).json({ message: "Not your listing" });

    // D-36 (T-049): archived, not deleted — the listing disappears for the lister and the public,
    // its allowances are released (not returned), and its history (photos, enquiries) is kept.
    await prisma.$transaction((tx) => archiveInTx(tx, userId, id));
    res.json({ message: "Property deleted" });
  } catch (err) {
    return allowanceErrorResponse(res, err, "Failed to delete property");
  }
};

/* =========================
   PUBLISH / STATUS
   ========================= */

export const getPublishedProperties = async (req: Request, res: Response) => {
  try {
    // T-048: bounded (100 per page by default and at most); the array shape is kept.
    const { take, skip } = pageOf(req, { def: 100, max: 100 });
    const where = { status: "PUBLISHED" as const };
    const [listings, total] = await Promise.all([
      prisma.property.findMany({
        where,
        include: { units: true, images: true, amenities: { include: { amenity: true } } },
        orderBy: { createdAt: "desc" },
        take,
        skip,
      }),
      prisma.property.count({ where }),
    ]);
    setTotal(res, total);
    res.json(listings);
  } catch (err) {
    serverError(res, "Failed to fetch properties", err);
  }
};

// PATCH /api/properties/:id/publish — uses one listing allowance (T-035, §16.6 Q-4).
export const publishProperty = async (req: Request, res: Response) => {
  try {
    const listerId = req.user?.id;
    if (!listerId) return res.status(401).json({ message: "Unauthorized" });
    await assertListerHasPhone(prisma, listerId); // CF-3 (A-54)
    const result = await prisma.$transaction((tx) =>
      publishInTx(tx, listerId, req.params.id, (p) => {
        assertPublishable(p);
      })
    );
    return res.json({ kind: "ok", property: result.property, quota: null });
  } catch (err: unknown) {
    return allowanceErrorResponse(res, err, "Failed to publish");
  }
};

// PATCH /api/properties/:id/status { newStatus } — publishing uses an allowance; unpublishing and
// returning to draft release it without giving it back (T-035, Q-6, Q-8).
export const changePropertyStatus = async (req: Request, res: Response) => {
  try {
    const { newStatus } = req.body as { newStatus?: ListingStatus };
    const listerId = req.user?.id;
    if (!listerId) return res.status(401).json({ message: "Unauthorized" });
    if (!newStatus) return res.status(400).json({ message: "newStatus is required" });
    if (!["DRAFT", "PUBLISHED", "UNPUBLISHED"].includes(newStatus)) return res.status(400).json({ message: "Invalid newStatus" });

    if (newStatus === "PUBLISHED") await assertListerHasPhone(prisma, listerId); // CF-3 (A-54)
    const updated = await prisma.$transaction(async (tx) => {
      if (newStatus === "PUBLISHED") {
        const r = await publishInTx(tx, listerId, req.params.id, (p) => {
          if (p.status === "PUBLISHED") throw new AllowanceError("NO_CHANGE", 400, "No change in status");
          assertPublishable(p);
        });
        return r.property;
      }
      return unpublishInTx(tx, listerId, req.params.id, newStatus);
    });
    return res.json({ kind: "ok", updated, quota: null });
  } catch (err: unknown) {
    return allowanceErrorResponse(res, err, "Failed to change status");
  }
};

// POST /api/properties/:id/feature — uses one featured allowance (T-035, Q-5).
export const featureProperty = async (req: Request, res: Response) => {
  try {
    const listerId = req.user?.id;
    if (!listerId) return res.status(401).json({ message: "Unauthorized" });
    const property = await prisma.$transaction((tx) => featureInTx(tx, listerId, req.params.id));
    return res.json(property);
  } catch (err: unknown) {
    return allowanceErrorResponse(res, err, "Failed to feature the listing");
  }
};

// POST /api/properties/:id/unfeature — the featured allowance is not returned (Q-6).
export const unfeatureProperty = async (req: Request, res: Response) => {
  try {
    const listerId = req.user?.id;
    if (!listerId) return res.status(401).json({ message: "Unauthorized" });
    const property = await prisma.$transaction((tx) => unfeatureInTx(tx, listerId, req.params.id));
    return res.json(property);
  } catch (err: unknown) {
    return allowanceErrorResponse(res, err, "Failed to unfeature the listing");
  }
};

function allowanceErrorResponse(res: Response, err: unknown, fallback: string) {
  if (err instanceof ListingQualityError) return res.status(400).json(qualityErrorBody(err.problems));
  if (err instanceof AllowanceError) {
    // safe: domain error message (AllowanceError texts are written for end users)
    const body: Record<string, unknown> = { message: err.message, code: err.code };
    if (err.code === "INCOMPLETE_LISTING") body.missing = err.missing ?? [];
    return res.status(err.httpStatus).json(body);
  }
  return serverError(res, fallback, err);
}

/* =========================
   MINE / IMAGES
   ========================= */
export const getMyProperties = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 12));
    const page = Math.max(1, Number(req.query.page) || 1);
    const status = req.query.status as string | undefined;

    const where: any = { listerId: userId, status: { not: "ARCHIVED" } };
    if (status && status !== "ARCHIVED") where.status = status;

    const [items, total] = await Promise.all([
      prisma.property.findMany({
        where,
        include: { images: true, units: true, amenities: { include: { amenity: true } } },
        orderBy: { updatedAt: "desc" },
        take: limit,
        skip: (page - 1) * limit,
      }),
      prisma.property.count({ where }),
    ]);

    // T-041 (R-L10): status counts over ALL of the caller's listings, not just this page.
    const grouped = await prisma.property.groupBy({ by: ["status"], where: { listerId: userId, status: { not: "ARCHIVED" } }, _count: { _all: true } });
    const featuredCount = await prisma.property.count({ where: { listerId: userId, featured: true } });
    const counts = { total: 0, PUBLISHED: 0, DRAFT: 0, UNPUBLISHED: 0, featured: featuredCount };
    for (const g of grouped) {
      counts[g.status as "PUBLISHED" | "DRAFT" | "UNPUBLISHED"] = g._count._all;
      counts.total += g._count._all;
    }
    res.json({ items, total, limit, page, pages: Math.ceil(total / limit), counts });
  } catch (err) {
    serverError(res, "Failed to load your properties", err);
  }
};

// GET /api/properties/stats/counties
export const getPropertyStatsByCounty = async (_req: Request, res: Response) => {
  try {
    const grouped = await prisma.property.groupBy({
      by: ["county"],
      where: { status: "PUBLISHED" },
      _count: { id: true },
      orderBy: { _count: { id: "desc" } },
    });

    const result = grouped.map((g) => ({
      county: g.county ?? "Unknown",
      count: g._count.id,
    }));

    res.json(result);
  } catch (err) {
    serverError(res, "Failed to compute stats by county", err);
  }
};

// Upload & remove image
export const uploadPropertyImage = async (req: Request, res: Response) => {
  try {
    const { id: propertyId } = req.params;
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const prop = await prisma.property.findUnique({ where: { id: propertyId } });
    if (!prop || prop.status === "ARCHIVED") return res.status(404).json({ message: "Property not found" });
    if (prop.listerId !== userId) return res.status(403).json({ message: "Not your listing" });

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

    const created = await prisma.image.create({
      data: { url: publicUrl, propertyId },
    });

    res.status(201).json(created);
  } catch (err) {
    serverError(res, "Failed to upload image", err);
  }
};

export const removePropertyImage = async (req: Request, res: Response) => {
  try {
    const { id: propertyId, imageId } = req.params;
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const prop = await prisma.property.findUnique({ where: { id: propertyId } });
    if (!prop || prop.status === "ARCHIVED") return res.status(404).json({ message: "Property not found" });
    if (prop.listerId !== userId) return res.status(403).json({ message: "Not your listing" });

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

    res.json({ message: "Image removed" });
  } catch (err) {
    serverError(res, "Failed to remove image", err);
  }
};

/* =========================
   CONTACT REVEAL (T-033, §16.8)
   ========================= */

// POST /api/properties/:id/contact-reveal  { channel: "phone" | "email" }
export const revealListerContact = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const channel = (req.body as { channel: "phone" | "email" }).channel;
    const result = await revealContact({
      propertyId: req.params.id,
      channel,
      ip: req.ip,
      userId: (req.user as { id?: string } | undefined)?.id ?? null,
    });
    if (result.kind === "NOT_FOUND") throw new DomainError("LISTING_NOT_FOUND", 404, "This listing is not available.");
    if (result.kind === "NOT_AVAILABLE") throw new DomainError("CONTACT_NOT_AVAILABLE", 404, "The lister has not shared this contact detail.");
    if (result.kind === "RATE_LIMITED") throw new DomainError("RATE_LIMITED", 429, "Too many requests. Please try again later.");
    return res.json({ channel, value: result.value });
  } catch (err) {
    next(err);
  }
};

// GET /api/properties/mine/contact-reveals — the lister's leads
export const getMyContactReveals = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req.user as { id?: string } | undefined)?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });
    return res.json(await leadsFor(userId));
  } catch (err) {
    next(err);
  }
};
