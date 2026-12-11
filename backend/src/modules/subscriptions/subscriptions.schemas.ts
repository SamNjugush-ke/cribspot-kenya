// backend/src/modules/subscriptions/subscriptions.schemas.ts — current contracts of the
// lister's own package read endpoints (T-020). They document existing behaviour only.
import { bearerAuth, LegacyErrorSchema, registry, z } from "../../lib/openapi/registry";

const isoDate = z.string().openapi({ format: "date-time", example: "2026-11-18T12:00:00.000Z" });

export const SubscriptionPlanSchema = registry.register(
  "SubscriptionPlan",
  z.object({
    id: z.string(),
    name: z.string().openapi({ example: "Starter Package" }),
    price: z.number().int().openapi({ description: "Price in KES, set by admins.", example: 1 }),
    durationInDays: z.number().int().openapi({ example: 60 }),
    totalListings: z.number().int().openapi({ description: "Listing allowance.", example: 5 }),
    featuredListings: z.number().int().openapi({ description: "Featured allowance.", example: 1 }),
    scope: z.enum(["RENTAL", "BNB", "MIXED"]).optional().openapi({ description: "Package type (§16.6)." }),
    stayListings: z.number().int().optional().openapi({ description: "BnB listing allowance." }),
    stayFeatured: z.number().int().optional().openapi({ description: "BnB featured allowance." }),
    isActive: z.boolean(),
    createdAt: isoDate,
  })
);

export const ActiveSubscriptionSchema = registry.register(
  "ActiveSubscription",
  z.object({
    id: z.string(),
    userId: z.string(),
    planId: z.string(),
    startedAt: isoDate,
    expiresAt: isoDate,
    remainingListings: z.number().int(),
    remainingFeatured: z.number().int(),
    isActive: z.boolean(),
    plan: SubscriptionPlanSchema,
  })
);

export const SubscriptionAggregateSchema = registry.register(
  "SubscriptionAggregate",
  z.object({
    activeCount: z.number().int(),
    remainingListings: z.number().int(),
    remainingFeatured: z.number().int(),
    totalListings: z.number().int().openapi({ description: "Sum of the plans' listing allowances." }),
    totalFeatured: z.number().int().openapi({ description: "Sum of the plans' featured allowances." }),
    expiresAtSoonest: isoDate.nullable(),
  })
);

export const ActiveSubscriptionsSchema = registry.register(
  "ActiveSubscriptions",
  z.object({
    userId: z.string(),
    now: isoDate,
    subscriptions: z.array(ActiveSubscriptionSchema).openapi({ description: "Active packages, soonest-expiring first." }),
    aggregate: SubscriptionAggregateSchema,
    primary: ActiveSubscriptionSchema.nullable().openapi({ description: "The soonest-expiring active package." }),
  })
);

export const MySubscriptionResponseSchema = registry.register(
  "MySubscriptionResponse",
  z.union([
    ActiveSubscriptionsSchema,
    z.object({ message: z.literal("No active subscription"), active: ActiveSubscriptionsSchema }),
  ])
);

export const UsageResponseSchema = registry.register(
  "SubscriptionUsage",
  z.object({
    remainingListings: z.number().int(),
    remainingFeatured: z.number().int(),
    totalListings: z.number().int(),
    totalFeatured: z.number().int(),
    usedPublished: z.number().int().openapi({ description: "The lister's currently published listings." }),
    activeCount: z.number().int(),
    expiresAtSoonest: isoDate.nullable(),
  })
);

const authErrors = {
  401: { description: "Missing, invalid or expired token.", content: { "application/json": { schema: LegacyErrorSchema } } },
  403: { description: "The account is banned.", content: { "application/json": { schema: LegacyErrorSchema } } },
  500: { description: "Server error.", content: { "application/json": { schema: LegacyErrorSchema } } },
};

registry.registerPath({
  method: "get",
  path: "/api/subscriptions/me",
  tags: ["Packages"],
  summary: "My active packages",
  description:
    "The caller's active packages (stacked, soonest-expiring first) and their aggregate allowances. " +
    'With no active package the body is `{ "message": "No active subscription", "active": … }`. ' +
    "Packages are created only by a successful payment or an admin grant (the former `POST /api/subscriptions` was removed, R-C1).",
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: { description: "Active packages.", content: { "application/json": { schema: MySubscriptionResponseSchema } } },
    ...authErrors,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/subscriptions/usage",
  tags: ["Packages"],
  summary: "My allowance usage",
  description: "Remaining and total allowances across the caller's active packages, and the number of published listings.",
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: { description: "Usage summary.", content: { "application/json": { schema: UsageResponseSchema } } },
    ...authErrors,
  },
});
