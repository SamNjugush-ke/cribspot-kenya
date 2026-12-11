// backend/src/modules/properties/contactReveal.schemas.ts — contact reveal and lister leads (T-033, §16.8).
import { bearerAuth, ErrorEnvelopeSchema, LegacyErrorSchema, registry, z } from "../../lib/openapi/registry";

export const ContactRevealParamsSchema = z.object({
  id: z.string().min(1).openapi({ description: "Listing (property) id.", example: "cmhx1example0001" }),
});

export const ContactRevealBodySchema = registry.register(
  "ContactRevealRequest",
  z
    .object({
      channel: z.enum(["phone", "email"]).openapi({ description: "Which contact detail to reveal.", example: "phone" }),
    })
    .strict()
);

export const ContactRevealResponseSchema = registry.register(
  "ContactRevealResponse",
  z.object({
    channel: z.enum(["phone", "email"]),
    value: z.string().openapi({ description: "The lister's phone number or email address.", example: "254712345678" }),
  })
);

export const ListerLeadsResponseSchema = registry.register(
  "ListerLeads",
  z.object({
    total: z.number().int().openapi({ description: "Contact reveals on all of the caller's listings.", example: 12 }),
    last30Days: z.number().int().openapi({ example: 5 }),
    phone: z.number().int().openapi({ description: "Reveals of the phone number." }),
    email: z.number().int().openapi({ description: "Reveals of the email address." }),
    byListing: z.array(
      z.object({
        propertyId: z.string(),
        title: z.string(),
        total: z.number().int(),
      })
    ),
  })
);

const envelope = (description: string) => ({ description, content: { "application/json": { schema: ErrorEnvelopeSchema } } });

registry.registerPath({
  method: "post",
  path: "/api/properties/{id}/contact-reveal",
  tags: ["Listings"],
  summary: "Reveal the lister's phone or email",
  description:
    "Public listing pages show the lister's phone and email masked; this reveals one of them for a PUBLISHED listing. " +
    "No sign-in needed (a signed-in caller is recorded). Each first reveal per visitor, listing and channel within 24 hours " +
    "is recorded as a lead for the lister (IP stored only as a keyed hash). Rate-limited per visitor (30 new reveals per hour) " +
    "and per listing (200 per hour).",
  request: {
    params: ContactRevealParamsSchema,
    body: { content: { "application/json": { schema: ContactRevealBodySchema } } },
  },
  responses: {
    200: { description: "The requested contact detail.", content: { "application/json": { schema: ContactRevealResponseSchema } } },
    400: envelope("Invalid body (`VALIDATION_ERROR`)."),
    404: envelope("Listing not found or not published (`LISTING_NOT_FOUND`), or the lister has no such detail (`CONTACT_NOT_AVAILABLE`)."),
    429: envelope("Too many reveals (`RATE_LIMITED`)."),
  },
});

registry.registerPath({
  method: "get",
  path: "/api/properties/mine/contact-reveals",
  tags: ["Listings"],
  summary: "My leads (contact reveals)",
  description: "How often visitors revealed the caller's phone or email on the caller's listings (§16.8).",
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: { description: "Lead counts.", content: { "application/json": { schema: ListerLeadsResponseSchema } } },
    401: { description: "Missing, invalid, expired or revoked token.", content: { "application/json": { schema: LegacyErrorSchema } } },
    403: { description: "The account is banned.", content: { "application/json": { schema: LegacyErrorSchema } } },
  },
});
