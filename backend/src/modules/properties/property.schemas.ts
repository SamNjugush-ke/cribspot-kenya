// backend/src/modules/properties/property.schemas.ts — listing contracts (T-039b, R-H10).
// Owner writes are validated, bounded and stripped to the allowed fields before they reach Prisma;
// fields that would let an owner take over or forge a listing are rejected outright.
import type { NextFunction, Request, Response } from "express";
import { bearerAuth, LegacyErrorSchema, registry, z } from "../../lib/openapi/registry";

/** Fields a lister may never set on their own listing (400 FORBIDDEN_FIELDS). */
/** `featured` too since T-035: featuring goes through POST /api/properties/{id}/feature (featured allowance). */
export const FORBIDDEN_LISTING_FIELDS = ["listerId", "lister", "consumedSlot", "createdAt", "updatedAt", "featured", "publishedAt"] as const;

const int = (max: number) => z.coerce.number().int().min(0).max(max);
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => text(max).nullable().optional();

export const UnitInputSchema = registry.register(
  "ListingUnitInput",
  z
    .object({
      type: text(60).min(1).default("Apartment").openapi({ example: "Apartment" }),
      bedrooms: int(100).openapi({ example: 2 }),
      bathrooms: int(100).openapi({ example: 1 }),
      rent: int(1_000_000_000).openapi({ description: "Monthly rent in KES.", example: 25000 }),
      available: int(100_000).default(1),
      count: int(100_000).optional(),
      rented: int(100_000).default(0),
      status: text(30).default("AVAILABLE"),
    })
    .transform((u) => ({ ...u, count: Math.max(1, u.count ?? u.available ?? 1) }))
);

const uploadUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((u) => /^https?:\/\//i.test(u) || u.startsWith("/uploads/"), "must be an http(s) URL or an /uploads/ path");

const baseFields = {
  title: text(200).optional().openapi({ example: "2-bedroom apartment in Kilimani" }),
  location: text(200).optional().openapi({ example: "Kilimani, Nairobi" }),
  description: text(10_000).optional(),
  county: optionalText(100),
  constituency: optionalText(100),
  ward: optionalText(100),
  area: optionalText(100),
  units: z.array(UnitInputSchema).max(50).optional(),
  /** Accepted for the existing wizards, which send it; ignored (publishing has its own endpoint). */
  status: z.literal("DRAFT").optional().openapi({ description: 'Ignored; only "DRAFT" is accepted. Publish with PATCH /api/properties/{id}/publish.' }),
};

export const CreateListingBodySchema = registry.register(
  "CreateListingRequest",
  z.object({
    ...baseFields,
    images: z.array(z.object({ url: uploadUrl })).max(30).optional(),
    publishNow: z.boolean().optional().openapi({ description: "Publish at once (uses one listing allowance)." }),
  })
);

export const UpdateListingBodySchema = registry.register(
  "UpdateListingRequest",
  z.object({
    ...baseFields,
    amenities: z.union([z.string().max(2000), z.array(z.string().max(100)).max(100)]).optional(),
  })
);

/**
 * Validates an owner write: forbidden fields → 400 FORBIDDEN_FIELDS; invalid values → 400
 * VALIDATION_ERROR; otherwise req.body is replaced by the parsed, stripped body.
 * Errors use the endpoints' existing `{ message, code }` shape (plus `details`).
 */
export function validateListingBody(schema: z.ZodType) {
  return (req: Request, res: Response, next: NextFunction) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const forbidden = FORBIDDEN_LISTING_FIELDS.filter((f) => f in body);
    if (typeof body.status === "string" && body.status !== "DRAFT") forbidden.push("status" as never);
    if (forbidden.length) {
      return res.status(400).json({ message: `These fields cannot be set here: ${forbidden.join(", ")}`, code: "FORBIDDEN_FIELDS" });
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        message: "Some listing details are invalid.",
        code: "VALIDATION_ERROR",
        details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    req.body = parsed.data;
    next();
  };
}

/* ------------------------------- OpenAPI ------------------------------- */

const isoDate = z.string().openapi({ format: "date-time" });
const PublicListerSchema = registry.register(
  "PublicLister",
  z.object({ id: z.string(), name: z.string(), createdAt: isoDate }).openapi({ description: "Phone and email are revealed on request (POST /api/properties/{id}/contact-reveal)." })
);
const FullListerSchema = registry.register(
  "ListerContact",
  z.object({ id: z.string(), name: z.string(), email: z.string(), phone: z.string().nullable(), createdAt: isoDate })
);
const ListingSchema = registry.register(
  "Listing",
  z.looseObject({
    id: z.string(),
    title: z.string(),
    location: z.string(),
    description: z.string(),
    county: z.string().nullable(),
    constituency: z.string().nullable(),
    ward: z.string().nullable(),
    area: z.string().nullable(),
    status: z.enum(["DRAFT", "PUBLISHED", "UNPUBLISHED", "ARCHIVED"]).openapi({ description: "ARCHIVED (D-36) appears only in listing-admin views." }),
    featured: z.boolean(),
    createdAt: isoDate,
    units: z.array(z.looseObject({ id: z.string(), type: z.string(), bedrooms: z.number(), bathrooms: z.number(), rent: z.number(), available: z.number() })),
    images: z.array(z.object({ id: z.string(), url: z.string(), propertyId: z.string() })),
    lister: z.union([PublicListerSchema, FullListerSchema]).optional().openapi({ description: "Public fields; the owner and listing admins get `ListerContact`." }),
  })
);
const ListingPageSchema = registry.register(
  "ListingPage",
  z.object({ items: z.array(ListingSchema), total: z.number().int(), page: z.number().int(), limit: z.number().int(), pages: z.number().int() })
);
const IdParam = z.object({ id: z.string().openapi({ description: "Listing id." }) });
const legacy = (d: string) => ({ description: d, content: { "application/json": { schema: LegacyErrorSchema } } });
const ok = (schema: z.ZodType, d: string) => ({ description: d, content: { "application/json": { schema } } });
const bearer = [{ [bearerAuth.name]: [] }];

/** T-058 (A-46): rule failures, one entry per problem; `unit` is the index into `units`. */
export const ListingQualityErrorSchema = registry.register(
  "ListingQualityError",
  z.object({
    message: z.string(),
    code: z.literal("LISTING_QUALITY"),
    problems: z.array(
      z.object({
        field: z.string().openapi({ description: "`description`, `images`, or a unit field: `type`, `bedrooms`, `bathrooms`, `rent`." }),
        unit: z.number().int().optional(),
        code: z.enum(["UNKNOWN_UNIT_TYPE", "BEDROOMS_INCONSISTENT", "BATHROOMS_OUT_OF_RANGE", "RENT_OUT_OF_RANGE", "DESCRIPTION_TOO_SHORT", "PHOTO_REQUIRED"]),
        message: z.string(),
      })
    ),
  }).openapi({
    description:
      "Listing rules (A-46): monthly rent KES 1,000–1,000,000 per unit; bedrooms by unit type — Apartment, Bungalow, Townhouse, Mansion 1–10; Bedsitter, Studio, Studio/Bedsitter, Hostel 0–1; Shop, Office, Warehouse 0; bathrooms 0 to bedrooms + 3; at least one photo; description of at least 30 characters. Unknown unit types are rejected on every create and edit; the other rules apply on publish and on edits of a live listing.",
  })
);
const qualityOr = (d: string) => ok(z.union([LegacyErrorSchema, ListingQualityErrorSchema]), d);
const writeErrors = {
  400: legacy("Invalid body (`VALIDATION_ERROR`) or forbidden fields (`FORBIDDEN_FIELDS`)."),
  401: legacy("Missing, invalid or revoked token."),
  403: legacy("Not your listing, or the account is banned."),
  404: legacy("Listing not found."),
  429: legacy("Too many writes (`RATE_LIMITED`; 30 per minute)."),
};

registry.registerPath({
  method: "get",
  path: "/api/properties",
  tags: ["Listings"],
  summary: "Search listings",
  description:
    "Paginated search. The public always gets PUBLISHED listings with the public lister fields (T-033). A listing admin's token (APPROVE_LISTINGS or SUPER_ADMIN) enables the `status` filter (`ALL` = any) and the lister's contact.",
  request: {
    query: z.object({
      county: z.string().optional(),
      constituency: z.string().optional(),
      ward: z.string().optional(),
      area: z.string().optional().openapi({ description: "Free text (area or location)." }),
      location: z.string().optional(),
      minPrice: z.string().optional(),
      maxPrice: z.string().optional(),
      bedrooms: z.string().optional(),
      type: z.string().optional().openapi({ description: "Unit type, e.g. Apartment." }),
      amenities: z.string().optional().openapi({ description: "Comma-separated amenity names (all must match)." }),
      featured: z.enum(["true", "false"]).optional(),
      status: z.string().optional().openapi({ description: "Admins only; ignored for everyone else." }),
      page: z.string().optional(),
      limit: z.string().optional().openapi({ description: "1–50, default 12." }),
    }),
  },
  responses: { 200: ok(ListingPageSchema, "A page of listings."), 500: legacy("Search failed.") },
});

for (const [path, summary, description] of [
  ["/api/properties/{id}", "Listing detail", "A PUBLISHED listing for the public; the owner and listing admins (with their token) also get drafts and unpublished listings, with the lister's contact."],
  ["/api/properties/{id}/details", "Listing detail (alias)", "Same as GET /api/properties/{id}."],
] as const) {
  registry.registerPath({
    method: "get",
    path,
    tags: ["Listings"],
    summary,
    description,
    request: { params: IdParam },
    responses: { 200: ok(ListingSchema, "The listing."), 404: legacy("Not found, or not published and not yours.") },
  });
}

registry.registerPath({
  method: "get",
  path: "/api/properties/{id}/similar",
  tags: ["Listings"],
  summary: "Similar listings",
  description: "Up to 8 PUBLISHED listings in the same county (or location) with the same unit type. Public lister fields only.",
  request: { params: IdParam },
  responses: { 200: ok(z.array(ListingSchema), "Similar listings."), 404: legacy("Base listing not found or not visible.") },
});

registry.registerPath({
  method: "get",
  path: "/api/properties/published",
  tags: ["Listings"],
  summary: "Published listings, newest first",
  description: "PUBLISHED listings without lister data, 100 per page at most (T-048). The total is in the `X-Total-Count` header.",
  request: {
    query: z.object({
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional().openapi({ description: "Default and maximum 100." }),
    }),
  },
  responses: { 200: ok(z.array(ListingSchema), "Published listings (`X-Total-Count` header: total).") },
});

registry.registerPath({
  method: "get",
  path: "/api/properties/stats/counties",
  tags: ["Listings"],
  summary: "Published listings per county",
  responses: { 200: ok(z.array(z.looseObject({ county: z.string().nullable(), count: z.number().int() })), "Counts per county.") },
});

registry.registerPath({
  method: "get",
  path: "/api/properties/stats/constituencies",
  tags: ["Listings"],
  summary: "Published listings per constituency of a county",
  request: { query: z.object({ county: z.string().openapi({ example: "Nairobi" }) }) },
  responses: { 200: ok(z.array(z.looseObject({ name: z.string(), count: z.number().int() })), "Counts per constituency."), 400: legacy("`County is required`.") },
});

registry.registerPath({
  method: "get",
  path: "/api/properties/areas",
  tags: ["Listings"],
  summary: "Area suggestions",
  description: "Distinct areas of PUBLISHED listings matching the query, for search autocomplete.",
  request: { query: z.object({ q: z.string().optional(), county: z.string().optional() }) },
  responses: { 200: ok(z.unknown(), "Suggestions.") },
});

registry.registerPath({
  method: "get",
  path: "/api/properties/mine",
  tags: ["Listings"],
  summary: "My listings",
  description: "The caller's own listings in every status (optional `status` filter).",
  security: bearer,
  request: { query: z.object({ status: z.enum(["DRAFT", "PUBLISHED", "UNPUBLISHED"]).optional(), limit: z.string().optional() }) },
  responses: {
    200: ok(
      z.looseObject({
        items: z.array(ListingSchema),
        total: z.number().int(),
        counts: z.object({ total: z.number().int(), PUBLISHED: z.number().int(), DRAFT: z.number().int(), UNPUBLISHED: z.number().int(), featured: z.number().int() }).openapi({ description: "Counts over ALL of the caller's listings (T-041)." }),
      }),
      "The caller's listings (paginated) and counts over all of them."
    ),
    401: legacy("Missing, invalid or revoked token."),
  },
});

registry.registerPath({
  method: "post",
  path: "/api/properties",
  tags: ["Listings"],
  summary: "Create a listing (draft, or publish at once)",
  description: "Creates the caller's listing. With `publishNow: true` the listing must be complete and one listing allowance is used (402 when none is left).",
  security: bearer,
  request: { body: { required: true, content: { "application/json": { schema: CreateListingBodySchema } } } },
  responses: {
    201: ok(z.object({ property: ListingSchema, quota: z.unknown().nullable() }), "Created (`quota` is the allowance used when published at once)."),
    ...writeErrors,
    400: qualityOr("Invalid body (`VALIDATION_ERROR`), forbidden fields (`FORBIDDEN_FIELDS`), incomplete (`INCOMPLETE_LISTING`) or rule failures (`LISTING_QUALITY`)."),
    409: legacy("No listing allowance left (`INSUFFICIENT_RENTAL_LISTING_ALLOWANCE`)."),
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/properties/{id}",
  tags: ["Listings"],
  summary: "Edit my listing",
  description: "Updates the caller's own listing. `units`, when given, replaces all units; `amenities` replaces the amenity set. Editing a live listing never uses an allowance.",
  security: bearer,
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: UpdateListingBodySchema } } } },
  responses: { 200: ok(ListingSchema, "Updated."), ...writeErrors, 400: qualityOr("Invalid body, forbidden fields, an unknown unit type, or — for a live listing — a rule failure (`LISTING_QUALITY`) or missing details (`INCOMPLETE_LISTING`). Nothing is saved.") },
});

registry.registerPath({
  method: "patch",
  path: "/api/properties/{id}/publish",
  tags: ["Listings"],
  summary: "Publish my listing",
  description: "Publishes a complete listing using one listing allowance (soonest-expiring package first).",
  security: bearer,
  request: { params: IdParam },
  responses: {
    200: ok(ListingSchema, "Published."),
    400: ok(z.union([LegacyErrorSchema, z.looseObject({ message: z.string(), missing: z.array(z.string()), code: z.literal("INCOMPLETE_LISTING") }), ListingQualityErrorSchema]), "Incomplete listing (`INCOMPLETE_LISTING`) or rule failures (`LISTING_QUALITY`)."),
    401: writeErrors[401],
    409: legacy("No listing allowance left (`INSUFFICIENT_RENTAL_LISTING_ALLOWANCE`, T-035)."),
    403: writeErrors[403],
    404: writeErrors[404],
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/properties/{id}/status",
  tags: ["Listings"],
  summary: "Change my listing's status",
  description: "`newStatus`: DRAFT, PUBLISHED or UNPUBLISHED. Publishing uses a listing allowance (409 `INSUFFICIENT_RENTAL_LISTING_ALLOWANCE` when none is left); unpublishing or returning to draft releases it without giving it back and ends any feature (A-31, Q-6, Q-8).",
  security: bearer,
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: z.object({ newStatus: z.enum(["DRAFT", "PUBLISHED", "UNPUBLISHED"]) }) } } } },
  responses: { 200: ok(ListingSchema, "Status changed."), 400: qualityOr("Invalid or unchanged status, incomplete listing (`INCOMPLETE_LISTING`) or rule failures (`LISTING_QUALITY`)."), 409: legacy("No listing allowance left (`INSUFFICIENT_RENTAL_LISTING_ALLOWANCE`)."), 401: writeErrors[401], 403: writeErrors[403], 404: writeErrors[404] },
});

registry.registerPath({
  method: "delete",
  path: "/api/properties/{id}",
  tags: ["Listings"],
  summary: "Delete my listing",
  description: "Archives the listing (D-36): it disappears for the lister and the public, its allowances are released (not returned), and its record, photos and enquiries are kept.",
  security: bearer,
  request: { params: IdParam },
  responses: { 200: ok(z.looseObject({ message: z.string() }), "Deleted (archived)."), 401: writeErrors[401], 403: writeErrors[403], 404: writeErrors[404] },
});

registry.registerPath({
  method: "post",
  path: "/api/properties/{id}/images",
  tags: ["Listings"],
  summary: "Upload a photo to my listing",
  description: "multipart/form-data with field `file` (JPEG, PNG, GIF or WebP by content, max 10 MB). The stored name and extension are chosen by the server (T-022).",
  security: bearer,
  request: { params: IdParam, body: { content: { "multipart/form-data": { schema: z.object({ file: z.string().openapi({ format: "binary" }) }) } } } },
  responses: {
    201: ok(z.looseObject({ id: z.string(), url: z.string() }), "Stored photo."),
    400: legacy("No file."),
    401: writeErrors[401],
    403: writeErrors[403],
    404: writeErrors[404],
    415: legacy("Not an accepted image type."),
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/properties/{id}/images/{imageId}",
  tags: ["Listings"],
  summary: "Remove a photo from my listing",
  security: bearer,
  request: { params: IdParam.extend({ imageId: z.string() }) },
  responses: { 200: ok(z.looseObject({ message: z.string() }), "Removed."), 401: writeErrors[401], 403: writeErrors[403], 404: writeErrors[404] },
});
