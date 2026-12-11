// backend/src/modules/stays/stay.schemas.ts — BnB stay listing contracts (A-49, §17.2). Every schema here
// validates requests and generates OpenAPI (SC-8). New endpoints use the E-7 error envelope.
import { bearerAuth, ErrorEnvelopeSchema, registry, z } from "../../lib/openapi/registry";

const t = (max: number) => z.string().trim().max(max, { message: `Must be at most ${max} characters.` });
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour).");
const int = (min: number, max: number) => z.number().int().min(min).max(max);

export const StayTypeSchema = z.enum(["ENTIRE_PLACE", "PRIVATE_ROOM", "BUNK_BED", "SHARED_SPACE"]);
export const PolicySchema = z.enum(["FLEXIBLE", "MODERATE", "FIRM"]).openapi({ description: "FLEXIBLE, MODERATE or FIRM. Each policy's thresholds (full refund up to N hours before check-in; the share refunded later) are platform settings (bnb.policies, GET /api/settings/public), snapshotted on each reservation." });

export const StayChargeInputSchema = registry.register(
  "StayChargeInput",
  z.strictObject({
    label: t(80).min(1).openapi({ example: "Cleaning fee" }),
    kind: z.enum(["FEE", "DISCOUNT"]),
    amountKes: int(1, 1_000_000).openapi({ example: 1500 }),
  })
);

const stayFields = {
  title: t(120).min(1).openapi({ example: "Garden cottage in Karen" }),
  description: t(5000),
  stayType: StayTypeSchema,
  propertyType: t(60).nullable().openapi({ example: "Cottage" }),
  bedrooms: int(0, 50),
  beds: int(0, 100),
  bathrooms: int(0, 50),
  maxGuests: int(1, 50),
  minNights: int(1, 365),
  maxNights: int(1, 365).nullable(),
  nightlyPriceKes: int(0, 10_000_000).openapi({ description: "Whole KES per night.", example: 6500 }),
  cancellationPolicy: PolicySchema,
  checkInTime: time.openapi({ example: "14:00" }),
  checkOutTime: time.openapi({ example: "10:00" }),
  county: t(100).nullable().openapi({ example: "Nairobi" }),
  area: t(100).nullable().openapi({ example: "Karen" }),
  exactLat: z.number().min(-90).max(90).nullable().openapi({ description: "Exact pin (private until CONFIRMED)." }),
  exactLng: z.number().min(-180).max(180).nullable(),
  mapLink: t(2048).nullable().openapi({ description: "A pasted map link; coordinates are taken from it when it has them (@lat,lng / q= / ll= / !3d!4d)." }),
  estate: t(120).nullable(),
  building: t(120).nullable(),
  floor: t(40).nullable(),
  houseNumber: t(40).nullable(),
  checkInDetails: t(2000).nullable(),
  charges: z.array(StayChargeInputSchema).max(20).openapi({ description: "Replaces all one-off fees and discounts." }),
  amenities: z.array(t(80).min(1)).max(60).openapi({ description: "Amenity names (scope STAY or BOTH); replaces the set." }),
};

export const CreateStayBodySchema = registry.register("CreateStayRequest", z.strictObject(stayFields).partial().required({ title: true }));
export const UpdateStayBodySchema = registry.register("UpdateStayRequest", z.strictObject(stayFields).partial());
export type StayInput = z.infer<typeof UpdateStayBodySchema>;

const Photo = z.object({ id: z.string(), url: z.string(), position: z.number().int(), alt: z.string().nullable() });
const Charge = z.object({ label: z.string(), kind: z.enum(["FEE", "DISCOUNT"]), amountKes: z.number().int() });

export const PublicStaySchema = registry.register(
  "PublicStay",
  z.object({
    id: z.string(),
    slug: z.string(),
    title: z.string(),
    description: z.string(),
    stayType: StayTypeSchema,
    propertyType: z.string().nullable(),
    bedrooms: z.number().int(),
    beds: z.number().int(),
    bathrooms: z.number().int(),
    maxGuests: z.number().int(),
    minNights: z.number().int(),
    maxNights: z.number().int().nullable(),
    nightlyPriceKes: z.number().int(),
    charges: z.array(Charge),
    cancellationPolicy: PolicySchema,
    checkInTime: z.string(),
    checkOutTime: z.string(),
    county: z.string().nullable(),
    area: z.string().nullable(),
    approxLat: z.number().nullable().openapi({ description: "Approximate point, 300–500 m from the real one. The exact point is never public." }),
    approxLng: z.number().nullable(),
    photos: z.array(Photo),
    amenities: z.array(z.string()),
    featured: z.boolean(),
    host: z.object({ id: z.string(), name: z.string() }),
    takingBookings: z.boolean().openapi({ description: "False while the host has an overdue payment confirmation (§17.5): shown, not bookable." }),
    updatedAt: z.string().openapi({ description: "Last change (ISO 8601); used as the sitemap's lastmod." }),
  })
);

export const HostStaySchema = registry.register(
  "HostStay",
  PublicStaySchema.extend({
    status: z.enum(["DRAFT", "PUBLISHED", "UNPUBLISHED", "SUSPENDED", "ARCHIVED"]),
    publishedAt: z.string().nullable(),
    suspendedReason: z.string().nullable(),
    exactLat: z.number().nullable(),
    exactLng: z.number().nullable(),
    mapLink: z.string().nullable(),
    estate: z.string().nullable(),
    building: z.string().nullable(),
    floor: z.string().nullable(),
    houseNumber: z.string().nullable(),
    checkInDetails: z.string().nullable(),
    publishProblems: z.array(z.object({ field: z.string(), code: z.string(), message: z.string() })).openapi({ description: "What still stops publishing (empty when publishable)." }),
  })
);

export const PhotoOrderBodySchema = registry.register("StayPhotoOrderRequest", z.strictObject({ photoIds: z.array(z.string().max(64)).min(1).max(20) }));

/* ------------------------------ OpenAPI paths ------------------------------ */

export const errBody = (d: string) => ({ description: d, content: { "application/json": { schema: ErrorEnvelopeSchema } } });
export const okJson = (schema: z.ZodType, d: string) => ({ description: d, content: { "application/json": { schema } } });
export const bearer = [{ [bearerAuth.name]: [] }];
const IdParam = z.object({ id: z.string() });
const hostErrors = { 401: errBody("Not signed in."), 403: errBody("Banned, or lacks `MANAGE_OWN_STAYS` (listers have it)."), 404: errBody("Not found, not yours, or BnB is off (`FEATURE_BNB`).") };
const host = (method: "get" | "post" | "patch" | "put" | "delete", path: string, summary: string, description: string, extra: object) =>
  registry.registerPath({ method, path, tags: ["BnB: host listings"], summary, description, security: bearer, ...extra } as never);

host("get", "/api/host/stays", "My stay listings", "Every non-archived stay of the caller, newest first, with what still stops publishing.", { responses: { 200: okJson(z.array(HostStaySchema), "My stays."), ...hostErrors } });
host("post", "/api/host/stays", "Create a stay (draft)", "Unknown fields are refused. Amenities must exist with scope STAY or BOTH (400 `UNKNOWN_AMENITY`).", {
  request: { body: { required: true, content: { "application/json": { schema: CreateStayBodySchema } } } },
  responses: { 201: okJson(HostStaySchema, "Created."), 400: errBody("Invalid input (`VALIDATION_ERROR`, `UNKNOWN_AMENITY`)."), ...hostErrors },
});
host("get", "/api/host/stays/{id}", "One of my stays (with private details)", "", { request: { params: IdParam }, responses: { 200: okJson(HostStaySchema, "The stay."), ...hostErrors } });
host("patch", "/api/host/stays/{id}", "Edit my stay", "A published stay must still meet the publish rules after the edit (400 `STAY_QUALITY`, nothing saved).", {
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: UpdateStayBodySchema } } } },
  responses: { 200: okJson(HostStaySchema, "Updated."), 400: errBody("Invalid input or a rule failure (`STAY_QUALITY`)."), 409: errBody("Archived or suspended."), ...hostErrors },
});
host("delete", "/api/host/stays/{id}", "Archive my stay", "Allowances released (not returned). Refused while it has requests or bookings in progress (409 `STAY_HAS_ACTIVE_RESERVATIONS`).", {
  request: { params: IdParam },
  responses: { 200: okJson(z.object({ id: z.string(), status: z.literal("ARCHIVED") }), "Archived."), 409: errBody("Active reservations."), ...hostErrors },
});
for (const [action, summary, description] of [
  ["publish", "Publish my stay", "Uses one BnB listing allowance (BNB or MIXED package, soonest expiry first). Rules: a title, a county, at least one photo, a description of at least 30 characters, a nightly price ≥ 1 and maxGuests ≥ 1 (400 `STAY_QUALITY`). 409 `INSUFFICIENT_STAY_LISTING_ALLOWANCE`."],
  ["unpublish", "Unpublish my stay", "The allowance is not returned (A-31); the feature ends too. Existing reservations continue."],
  ["feature", "Feature my stay", "Uses one BnB featured allowance; the stay must be published. 409 `INSUFFICIENT_STAY_FEATURED_ALLOWANCE`."],
  ["unfeature", "Stop featuring my stay", "The featured allowance is not returned."],
] as const) {
  host("post", `/api/host/stays/{id}/${action}`, summary, description, {
    request: { params: IdParam },
    responses: { 200: okJson(HostStaySchema, "Done."), 400: errBody("Rule failure (`STAY_QUALITY`)."), 409: errBody("Wrong state or no allowance left."), ...hostErrors },
  });
}
host("post", "/api/host/stays/{id}/photos", "Add a photo", "JPEG, PNG, GIF or WebP by content, at most 10 MB, at most 20 photos; the server chooses the file name (T-022).", {
  request: { params: IdParam, body: { required: true, content: { "multipart/form-data": { schema: z.object({ file: z.string().openapi({ format: "binary" }), alt: z.string().max(200).optional() }) } } } },
  responses: { 201: okJson(Photo, "Added."), 400: errBody("No file or too many photos."), 413: errBody("File too large."), 415: errBody("Not an accepted image."), ...hostErrors },
});
host("delete", "/api/host/stays/{id}/photos/{photoId}", "Remove a photo", "A published stay keeps at least one photo (400 `STAY_QUALITY`).", {
  request: { params: z.object({ id: z.string(), photoId: z.string() }) },
  responses: { 200: okJson(z.object({ ok: z.literal(true) }), "Removed."), 400: errBody("Last photo of a published stay."), ...hostErrors },
});
host("put", "/api/host/stays/{id}/photos/order", "Reorder photos", "`photoIds` lists every photo of the stay in the new order.", {
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: PhotoOrderBodySchema } } } },
  responses: { 200: okJson(z.array(Photo), "New order."), 400: errBody("The list does not match the stay's photos."), ...hostErrors },
});
