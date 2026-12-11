// backend/src/modules/allowances/allowance.schemas.ts — allowance contracts (T-035, §16.6).
import { bearerAuth, LegacyErrorSchema, registry, z } from "../../lib/openapi/registry";

const Meter = z.object({
  remaining: z.number().int().openapi({ description: "Allowances left on the package." }),
  inUse: z.number().int().openapi({ description: "Listings the package currently covers." }),
  used: z.number().int().openapi({ description: "Allowances used under the ledger (active or released; not returned, A-31)." }),
  granted: z.number().int().openapi({ description: "remaining + used." }),
});
const Meters = z.object({ listings: Meter, featured: Meter, stayListings: Meter, stayFeatured: Meter });

export const MyAllowancesSchema = registry.register(
  "MyAllowances",
  z.object({
    packages: z.array(
      z.object({
        subscriptionId: z.string(),
        plan: z.object({ id: z.string(), name: z.string(), scope: z.enum(["RENTAL", "BNB", "MIXED"]) }),
        startedAt: z.string().openapi({ format: "date-time" }),
        expiresAt: z.string().openapi({ format: "date-time" }),
        allowances: Meters,
        listings: z.array(z.object({ propertyId: z.string(), title: z.string(), kind: z.enum(["RENTAL_LISTING", "RENTAL_FEATURED", "STAY_LISTING", "STAY_FEATURED"]) })),
      })
    ).openapi({ description: "Active packages, soonest-expiring first." }),
    totals: Meters,
  })
);

const legacy = (d: string) => ({ description: d, content: { "application/json": { schema: LegacyErrorSchema } } });

registry.registerPath({
  method: "get",
  path: "/api/me/allowances",
  tags: ["Packages"],
  summary: "My allowances per package",
  description: "Per active package and in total: remaining, in use, used and granted listing and featured allowances, and the listings each package covers (§16.6). Rental allowances are `listings`/`featured`; BnB ones stay 0 until Wave 3.",
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: { description: "Allowances.", content: { "application/json": { schema: MyAllowancesSchema } } },
    401: legacy("Missing, invalid or revoked token."),
    403: legacy("The account is banned."),
  },
});

for (const [path, summary, description] of [
  ["/api/properties/{id}/feature", "Feature my published listing", "Uses one featured allowance from the soonest-expiring package that has one (Q-5). 409 `INSUFFICIENT_RENTAL_FEATURED_ALLOWANCE` when none is left; 400 `NOT_PUBLISHED` for an unpublished listing. Already featured → unchanged."],
  ["/api/properties/{id}/unfeature", "Stop featuring my listing", "Releases the featured allowance; it is NOT returned (Q-6, A-31). The listing stays published."],
] as const) {
  registry.registerPath({
    method: "post",
    path,
    tags: ["Listings"],
    summary,
    description,
    security: [{ [bearerAuth.name]: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: "The listing.", content: { "application/json": { schema: z.unknown() } } },
      400: legacy("Not published (`NOT_PUBLISHED`)."),
      401: legacy("Missing, invalid or revoked token."),
      403: legacy("Not your listing, or banned."),
      404: legacy("Listing not found."),
      409: legacy("No featured allowance left (`INSUFFICIENT_RENTAL_FEATURED_ALLOWANCE`)."),
    },
  });
}
