// backend/src/modules/stays/public.schemas.ts — public stays and host date blocks (A-49): contracts + OpenAPI.
import { registry, z } from "../../lib/openapi/registry";
import { bearer, errBody, okJson, PublicStaySchema, StayTypeSchema } from "./stay.schemas";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const num = (max: number) => z.coerce.number().int().min(0).max(max);

export const SearchQuerySchema = z.strictObject({
  county: z.string().trim().max(100).optional(),
  area: z.string().trim().max(100).optional(),
  checkIn: date.optional(),
  checkOut: date.optional(),
  guests: z.coerce.number().int().min(1).max(50).optional(),
  minPrice: num(10_000_000).optional(),
  maxPrice: num(10_000_000).optional(),
  type: StayTypeSchema.optional(),
  amenities: z.string().max(1000).optional().openapi({ description: "Comma-separated amenity names; every one must match." }),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  perPage: z.coerce.number().int().min(1).max(50).optional(),
});
export const AvailabilityQuerySchema = z.strictObject({ from: date.optional(), to: date.optional() });
export const QuoteQuerySchema = z.strictObject({ checkIn: date, checkOut: date, guests: z.coerce.number().int().min(1).max(50).default(1) });
export const BlockBodySchema = registry.register("StayBlockRequest", z.strictObject({ startDate: date, endDate: date.openapi({ description: "Exclusive: the first night not blocked." }), note: z.string().trim().max(200).optional() }));

const Price = z.object({ nights: z.number().int(), totalKes: z.number().int(), nightlyPriceKes: z.number().int(), forDates: z.boolean() });
const Card = PublicStaySchema.extend({ price: Price.openapi({ description: "Grand total for the chosen dates, or for one night without dates." }) });
const Line = z.object({ label: z.string(), amountKes: z.number().int() });
export const QuoteSchema = registry.register(
  "StayQuote",
  z.object({
    stayId: z.string(),
    checkIn: z.string(),
    checkOut: z.string(),
    guests: z.number().int(),
    nights: z.number().int(),
    nightlyPriceKes: z.number().int(),
    subtotalKes: z.number().int(),
    fees: z.array(Line),
    discounts: z.array(Line),
    feesKes: z.number().int(),
    discountsKes: z.number().int(),
    totalKes: z.number().int().openapi({ description: "nightly × nights + fees − discounts, never below 0." }),
    available: z.boolean(),
    problems: z.array(z.string()),
  })
);
const Block = z.object({ id: z.string(), kind: z.enum(["RESERVATION", "HOST_BLOCK"]), start: z.string(), end: z.string(), note: z.string().nullable(), reservation: z.object({ code: z.string(), status: z.string() }).nullable() });

const pub = (path: string, summary: string, description: string, extra: object) => registry.registerPath({ method: "get", path, tags: ["BnB: stays (public)"], summary, description, ...extra } as never);
const off = { 404: errBody("Not found, not published, the host is suspended, or BnB is off.") };

pub("/api/stays", "Search stays", "Published stays of hosts who are not suspended. With dates, stays that have any overlapping request, booking or block are left out, and min/max nights apply. Cards show the grand total for the dates (or one night). Hosts with an overdue payment confirmation are shown with `takingBookings: false`.", {
  request: { query: SearchQuerySchema },
  responses: { 200: okJson(z.object({ page: z.number().int(), perPage: z.number().int(), total: z.number().int(), nights: z.number().int(), dates: z.object({ checkIn: z.string(), checkOut: z.string() }).nullable(), items: z.array(Card) }), "A page of stays."), 400: errBody("Invalid query (`VALIDATION_ERROR`, `INVALID_DATES`)."), ...off },
});
pub("/api/stays/{idOrSlug}", "A stay", "Public view: approximate location only; no exact pin, address or check-in details.", { request: { params: z.object({ idOrSlug: z.string() }) }, responses: { 200: okJson(PublicStaySchema, "The stay."), ...off } });
pub("/api/stays/{id}/availability", "Blocked dates of a stay", "Blocked ranges only `[start, end)` (no reasons). Window up to 400 days; default 180 days from today (Nairobi).", {
  request: { params: z.object({ id: z.string() }), query: AvailabilityQuerySchema },
  responses: { 200: okJson(z.object({ from: z.string(), to: z.string(), blocked: z.array(z.object({ start: z.string(), end: z.string() })) }), "Blocked ranges."), 400: errBody("Invalid window."), ...off },
});
pub("/api/stays/{id}/quote", "Price for dates", "Server-side price with the breakdown, plus whether the dates can be requested now (`available`, `problems`).", {
  request: { params: z.object({ id: z.string() }), query: QuoteQuerySchema },
  responses: { 200: okJson(QuoteSchema, "The quote."), 400: errBody("Invalid dates."), ...off },
});

const hostP = (method: "get" | "post" | "delete", path: string, summary: string, description: string, extra: object) =>
  registry.registerPath({ method, path, tags: ["BnB: host listings"], summary, description, security: bearer, ...extra } as never);
const hostErrors = { 401: errBody("Not signed in."), 403: errBody("Lacks `MANAGE_OWN_STAYS`."), 404: errBody("Not found or not yours.") };
hostP("get", "/api/host/stays/{id}/blocks", "Upcoming blocked dates of my stay", "Manual blocks and reservations holding dates.", { request: { params: z.object({ id: z.string() }) }, responses: { 200: okJson(z.array(Block), "Blocks."), ...hostErrors } });
hostP("post", "/api/host/stays/{id}/blocks", "Block dates", "409 `DATES_UNAVAILABLE` when the range overlaps a request, booking or another block.", {
  request: { params: z.object({ id: z.string() }), body: { required: true, content: { "application/json": { schema: BlockBodySchema } } } },
  responses: { 201: okJson(Block, "Blocked."), 400: errBody("Invalid dates."), 409: errBody("Overlap."), ...hostErrors },
});
hostP("delete", "/api/host/stays/{id}/blocks/{blockId}", "Unblock dates", "Only manual blocks; reservations are released by their own transitions.", {
  request: { params: z.object({ id: z.string(), blockId: z.string() }) },
  responses: { 200: okJson(z.object({ ok: z.literal(true) }), "Unblocked."), ...hostErrors },
});

/* CF-3 (A-54): the host's phone, masked on the stay page until revealed. */
export const StayContactRevealBodySchema = registry.register(
  "StayContactRevealRequest",
  z.strictObject({ channel: z.literal("phone").default("phone").openapi({ description: "Only the phone is revealed for stays." }) })
);
export const StayContactRevealResponseSchema = registry.register(
  "StayContactRevealResponse",
  z.object({ channel: z.literal("phone"), value: z.string().openapi({ description: "The host's phone, digits only (2547XXXXXXXX).", example: "254712345678" }) })
);
registry.registerPath({
  method: "post",
  path: "/api/stays/{id}/contact-reveal",
  tags: ["BnB: stays (public)"],
  summary: "Reveal the host's phone",
  description:
    "A-54: the stay page shows the host's phone masked; this reveals it for a PUBLISHED stay of a host who is not suspended. " +
    "No sign-in needed (a signed-in caller is recorded). Each first reveal per visitor and stay within 24 hours is recorded as a lead " +
    "(IP stored only as a keyed hash). Rate-limited per visitor (30 new reveals per hour) and per stay (200 per hour). " +
    "The phone never appears in search or stay data.",
  request: { params: z.object({ id: z.string() }), body: { content: { "application/json": { schema: StayContactRevealBodySchema } } } },
  responses: {
    200: okJson(StayContactRevealResponseSchema, "The host's phone."),
    400: errBody("Invalid body (`VALIDATION_ERROR`)."),
    404: errBody("Stay not found or not public (`NOT_FOUND`), the host has no phone (`CONTACT_NOT_AVAILABLE`), or BnB is off."),
    429: errBody("Too many reveals (`RATE_LIMITED`)."),
  },
});
