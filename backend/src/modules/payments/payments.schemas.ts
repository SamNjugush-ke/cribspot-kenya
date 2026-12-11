// backend/src/modules/payments/payments.schemas.ts — checkout, payment history, plans and admin
// package contracts (T-039c, R-H10). The M-PESA callback contract is in mpesaCallback.schemas.ts (T-021).
import { bearerAuth, LegacyErrorSchema, registry, z } from "../../lib/openapi/registry";
import { SubscriptionPlanSchema } from "../subscriptions/subscriptions.schemas";

const isoDate = z.string().openapi({ format: "date-time" });
const id = z.string().trim().min(1);
const bearer = [{ [bearerAuth.name]: [] }];
const legacy = (d: string) => ({ description: d, content: { "application/json": { schema: LegacyErrorSchema } } });
const ok = (schema: z.ZodType, d: string) => ({ description: d, content: { "application/json": { schema } } });
const authErrors = { 401: legacy("Missing, invalid or revoked token."), 403: legacy("Banned, or missing the required permission.") };

/* ------------------------------- Checkout ------------------------------- */

export const CheckoutBodySchema = registry.register(
  "CheckoutRequest",
  z.object({
    planId: id.openapi({ description: "The package to buy or extend." }),
    phone: z.string().trim().min(1).max(20).openapi({ description: "Kenyan M-PESA number: 07XXXXXXXX, 01XXXXXXXX, 7XXXXXXXX, 1XXXXXXXX, 2547XXXXXXXX, 2541XXXXXXXX or +254… (spaces and dashes allowed); sent to M-PESA as 2547…/2541….", example: "0712345678" }),
    targetSubscriptionId: id.nullable().optional().openapi({ description: "Extend this active package of the caller (omit to buy a new one)." }),
    couponCode: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional()
      .openapi({ description: "Optional coupon (§16.7): checked and reserved with the payment; the STK amount is the discounted price. A coupon problem → 400 with a `COUPON_*` code." }),
  })
);

const CheckoutResponseSchema = registry.register(
  "CheckoutResponse",
  z.looseObject({
    message: z.string().openapi({ example: "STK push initiated" }),
    paymentId: z.string(),
    status: z.enum(["PENDING", "SUCCESS", "FAILED", "EXPIRED"]).optional().openapi({ description: "On a replay or reuse: the existing payment's status." }),
    providerRef: z.string().nullable().optional().openapi({ description: "Daraja CheckoutRequestID." }),
    providerMsg: z.string().optional(),
  })
);

const checkoutDoc = (path: string, deprecated: boolean) =>
  registry.registerPath({
    method: "post",
    path,
    tags: ["Payments"],
    summary: deprecated ? `Start an M-PESA payment (alias of /api/payments/mpesa/init)` : "Start an M-PESA payment (STK push)",
    deprecated,
    description:
      "Sends an STK prompt for the package price (set by admins, A-30). Header `Idempotency-Key` (16–128 of A–Z a–z 0–9 - _): one per checkout attempt; " +
      "a replay returns the same payment. A PENDING payment for the same package and target from the last 2 minutes is returned instead of a second prompt (T-037). " +
      "The package is activated only by the confirmed callback or the reconcile job (T-021).",
    security: bearer,
    request: {
      headers: z.object({ "Idempotency-Key": z.string().optional() }),
      body: { required: true, content: { "application/json": { schema: CheckoutBodySchema } } },
    },
    responses: {
      201: ok(CheckoutResponseSchema, "STK prompt sent."),
      200: ok(CheckoutResponseSchema, "Replay of the same key, or a recent pending payment reused (no new prompt)."),
      400: legacy("Invalid body, phone or Idempotency-Key, or a target package that is not the caller's."),
      ...authErrors,
      404: legacy("Plan not found or inactive."),
      409: legacy("The Idempotency-Key was used for a different purchase."),
      429: legacy("Too many writes (`RATE_LIMITED`)."),
      502: legacy("M-PESA did not accept the request; the payment is FAILED."),
    },
  });
checkoutDoc("/api/payments/mpesa/init", false);
checkoutDoc("/api/payments/checkout", true);
checkoutDoc("/api/payments/stkpush", true);

const PaymentSchema = registry.register(
  "Payment",
  z.looseObject({
    id: z.string(),
    userId: z.string(),
    planId: z.string(),
    amount: z.number().int(),
    status: z.enum(["PENDING", "SUCCESS", "FAILED", "EXPIRED"]),
    provider: z.enum(["MPESA", "CARD"]),
    externalRef: z.string().nullable(),
    transactionCode: z.string().nullable().openapi({ description: "M-PESA receipt; null when confirmed by the reconcile job." }),
    targetSubscriptionId: z.string().nullable(),
    resultCode: z.number().int().nullable().optional().openapi({ description: "A-60: M-PESA's final result code for this attempt (support)." }),
    resultDesc: z.string().nullable().optional(),
    resultVia: z.string().nullable().optional().openapi({ description: "Where the final result came from: CALLBACK, RECONCILE, CALLBACK_CONFIRMED_BY_QUERY, QUERY_CONTRADICTS_CALLBACK." }),
    earlyResultCode: z.number().int().nullable().optional().openapi({ description: "A provisional failure received inside the 90 s prompt window (not final)." }),
    earlyResultDesc: z.string().nullable().optional(),
    earlyResultAt: isoDate.nullable().optional(),
    stkResponseCode: z.string().nullable().optional().openapi({ description: "Daraja's answer to the STK push request." }),
    stkResponseDesc: z.string().nullable().optional(),
    createdAt: isoDate,
    plan: SubscriptionPlanSchema.optional(),
  })
);

registry.registerPath({
  method: "get",
  path: "/api/payments/mine",
  tags: ["Payments"],
  summary: "My payments",
  description: "The caller's payments, newest first, with their plan. The checkout dialog polls this every 3 s while waiting.",
  security: bearer,
  responses: { 200: ok(z.array(PaymentSchema), "Payments."), ...authErrors },
});

registry.registerPath({
  method: "get",
  path: "/api/payments",
  tags: ["Payments"],
  summary: "All payments (admin)",
  description: "Requires VIEW_TRANSACTIONS_ALL. Filters: status, provider (or method), from/to dates, q (reference, receipt or user email), take (1–500, default 200).",
  security: bearer,
  request: {
    query: z.object({
      status: z.enum(["PENDING", "SUCCESS", "FAILED", "EXPIRED"]).optional(),
      provider: z.enum(["MPESA", "CARD"]).optional(),
      method: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      q: z.string().optional(),
      take: z.string().optional(),
    }),
  },
  responses: {
    200: ok(z.object({ items: z.array(PaymentSchema), meta: z.object({ take: z.number().int() }) }), "Payments with plan and user."),
    ...authErrors,
  },
});

/* -------------------------------- Plans -------------------------------- */

const allowance = (d: string, example: number) => z.coerce.number().int().min(0).max(100_000).openapi({ description: d, example });
const planFields = {
  name: z.string().trim().min(1).max(80).openapi({ example: "Starter Package" }),
  price: z.coerce.number().int().min(1).max(1_000_000).openapi({ description: "KES, whole shillings, at least 1. Set by admins (A-30).", example: 1 }),
  durationInDays: z.coerce.number().int().min(1).max(3650).openapi({ example: 60 }),
  totalListings: allowance("Rental listing allowance (0 for a BnB package).", 5),
  featuredListings: allowance("Rental featured allowance (0 for a BnB package).", 1),
  stayListings: allowance("BnB listing allowance (0 for a rental package).", 0),
  stayFeatured: allowance("BnB featured allowance (0 for a rental package).", 0),
  /** §16.6 Q-1 (H-034): RENTAL, BNB or MIXED; locked once a subscription uses the package. */
  scope: z.enum(["RENTAL", "BNB", "MIXED"]).openapi({
    description:
      "Package type. RENTAL: rental listings ≥ 1, BnB 0. BNB: BnB listings ≥ 1, rental 0. MIXED: both ≥ 1. Featured ≤ listings per type. Cannot change once a subscription uses the package (409 PLAN_TYPE_LOCKED).",
  }),
};
// The type rules are checked on the whole package (after merging an update) by modules/plans/planRules.ts.
export const CreatePlanBodySchema = registry.register(
  "CreatePlanRequest",
  z.object({
    ...planFields,
    totalListings: planFields.totalListings.default(0),
    featuredListings: planFields.featuredListings.default(0),
    stayListings: planFields.stayListings.default(0),
    stayFeatured: planFields.stayFeatured.default(0),
    scope: planFields.scope.default("RENTAL"),
  })
);
export const UpdatePlanBodySchema = registry.register("UpdatePlanRequest", z.object(planFields).partial());
const PlanIdParam = z.object({ id: z.string() });

registry.registerPath({
  method: "get",
  path: "/api/plans",
  tags: ["Packages"],
  summary: "Packages on sale",
  description: "Active packages, for the pricing and billing pages.",
  responses: { 200: ok(z.array(SubscriptionPlanSchema), "Active packages.") },
});
registry.registerPath({
  method: "get",
  path: "/api/plans/admin",
  tags: ["Packages"],
  summary: "All packages (admin)",
  description: "Requires MANAGE_PACKAGES. Includes suspended packages.",
  security: bearer,
  responses: { 200: ok(z.array(SubscriptionPlanSchema), "All packages."), ...authErrors },
});
registry.registerPath({
  method: "post",
  path: "/api/plans",
  tags: ["Packages"],
  summary: "Create a package (admin)",
  description: "Requires MANAGE_PACKAGES.",
  security: bearer,
  request: { body: { required: true, content: { "application/json": { schema: CreatePlanBodySchema } } } },
  responses: { 201: ok(SubscriptionPlanSchema, "Created."), 400: legacy("Invalid fields (`VALIDATION_ERROR`)."), ...authErrors },
});
registry.registerPath({
  method: "put",
  path: "/api/plans/{id}",
  tags: ["Packages"],
  summary: "Edit a package (admin)",
  description: "Requires MANAGE_PACKAGES. Only the given fields change; running packages keep what they were sold with.",
  security: bearer,
  request: { params: PlanIdParam, body: { required: true, content: { "application/json": { schema: UpdatePlanBodySchema } } } },
  responses: { 200: ok(SubscriptionPlanSchema, "Updated."), 400: legacy("Invalid fields (`VALIDATION_ERROR`)."), ...authErrors, 404: legacy("Package not found."), 409: legacy("`PLAN_TYPE_LOCKED`: the package type cannot change once a subscription uses it.") },
});
for (const [suffix, summary, description] of [
  ["toggle", "Switch a package on or off (admin)", "Requires MANAGE_PACKAGES. Turning off is refused while buyers hold it active."],
  ["suspend", "Stop selling a package (admin)", "Requires MANAGE_PACKAGES. Allowed with active buyers; hidden from /api/plans."],
  ["resume", "Resume selling a package (admin)", "Requires MANAGE_PACKAGES."],
] as const) {
  registry.registerPath({
    method: "patch",
    path: `/api/plans/{id}/${suffix}`,
    tags: ["Packages"],
    summary,
    description,
    security: bearer,
    request: { params: PlanIdParam },
    responses: { 200: ok(z.unknown(), "Updated package."), 400: legacy("Not allowed in the package's current state."), ...authErrors, 404: legacy("Package not found.") },
  });
}
registry.registerPath({
  method: "delete",
  path: "/api/plans/{id}",
  tags: ["Packages"],
  summary: "Delete a package (admin)",
  description: "Requires MANAGE_PACKAGES. Refused while the package has subscriptions or payments.",
  security: bearer,
  request: { params: PlanIdParam },
  responses: { 200: ok(z.unknown(), "Deleted."), 400: legacy("In use; suspend it instead."), ...authErrors, 404: legacy("Package not found.") },
});

/* --------------------------- Admin packages --------------------------- */

const isoInput = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "must be a date");
export const AdminGrantBodySchema = registry.register(
  "AdminGrantPackageRequest",
  z.object({
    userId: id,
    planId: id,
    startsAt: isoInput.optional(),
    expiresAt: isoInput.optional(),
    extendIfActive: z.boolean().optional().openapi({ description: "Extend the user's active package of this plan instead of adding a new one." }),
  })
);
export const AdminExtendBodySchema = registry.register(
  "AdminExtendPackageRequest",
  z
    .object({ days: z.coerce.number().int().min(1).max(3650).optional(), expiresAt: isoInput.optional() })
    .refine((b) => b.days !== undefined || b.expiresAt !== undefined, "days or expiresAt is required")
);
export const AdminResetUsageBodySchema = registry.register(
  "AdminResetUsageRequest",
  z.object({
    remainingListings: z.coerce.number().int().min(0).max(100_000).optional(),
    remainingFeatured: z.coerce.number().int().min(0).max(100_000).optional(),
    resetToPlanDefaults: z.boolean().optional(),
  })
);

registry.registerPath({
  method: "get",
  path: "/api/admin/subscriptions",
  tags: ["Admin: packages"],
  summary: "Packages held by users (admin)",
  description: "Requires VIEW_QUOTA_DASHBOARDS.",
  security: bearer,
  responses: { 200: ok(z.unknown(), "Subscriptions with user and plan."), ...authErrors },
});
for (const [method, path, schema, summary] of [
  ["post", "/api/admin/subscriptions/grant", AdminGrantBodySchema, "Grant a package without payment (admin, audited)"],
  ["patch", "/api/admin/subscriptions/{id}/extend", AdminExtendBodySchema, "Extend a held package (admin, audited)"],
  ["patch", "/api/admin/subscriptions/{id}/reset-usage", AdminResetUsageBodySchema, "Reset a package's remaining allowances (admin, audited)"],
] as const) {
  registry.registerPath({
    method,
    path,
    tags: ["Admin: packages"],
    summary,
    description: "Requires ASSIGN_PACKAGES. Errors use `{ error }`.",
    security: bearer,
    request: {
      ...(path.includes("{id}") ? { params: z.object({ id: z.string() }) } : {}),
      body: { required: true, content: { "application/json": { schema } } },
    },
    responses: { 200: ok(z.unknown(), "Done."), 400: legacy("Invalid body (`VALIDATION_ERROR`)."), ...authErrors, 404: legacy("User, plan or package not found.") },
  });
}
