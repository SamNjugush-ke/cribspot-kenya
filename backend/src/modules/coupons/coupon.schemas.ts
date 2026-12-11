// §16.7 (A-34, T-057): coupon contracts (quote, admin) — Zod for validation and OpenAPI.
import { bearerAuth, LegacyErrorSchema, registry, z } from "../../lib/openapi/registry";

const bearer = [{ [bearerAuth.name]: [] }];
const legacy = (d: string) => ({ description: d, content: { "application/json": { schema: LegacyErrorSchema } } });
const ok = (schema: z.ZodType, d: string) => ({ description: d, content: { "application/json": { schema } } });
const id = z.string().trim().min(1);
const isoDate = z.string().openapi({ format: "date-time" });
const authErrors = { 401: legacy("Missing, invalid or revoked token."), 403: legacy("Banned, or missing the `MANAGE_PACKAGES` permission.") };

export const CouponCode = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/, "Coupon codes use letters, digits, '-' and '_'.")
  .openapi({ example: "WELCOME10", description: "Case-insensitive; stored in upper case." });

const COUPON_ERRORS =
  "400 with `code`: `COUPON_NOT_FOUND`, `COUPON_INACTIVE`, `COUPON_NOT_STARTED`, `COUPON_EXPIRED`, `COUPON_NOT_FOR_PLAN`, `COUPON_LIMIT_REACHED`, `COUPON_USER_LIMIT_REACHED`.";

/* -------------------------------- Quote -------------------------------- */

export const QuoteBodySchema = registry.register(
  "PaymentQuoteRequest",
  z.object({ planId: id, couponCode: CouponCode.optional(), targetSubscriptionId: id.nullable().optional() })
);
const CouponSummary = z.object({ code: z.string(), description: z.string().nullable(), percentOff: z.number().int().nullable(), amountOff: z.number().int().nullable() });
const QuoteSchema = registry.register(
  "PaymentQuote",
  z.object({
    planId: z.string(),
    listPriceKes: z.number().int(),
    discountKes: z.number().int(),
    payableKes: z.number().int().openapi({ description: "max(1, ceil(list − discount)): never free." }),
    coupon: CouponSummary.nullable(),
  })
);
registry.registerPath({
  method: "post",
  path: "/api/payments/quote",
  tags: ["Payments"],
  summary: "Price of a package, with an optional coupon (§16.7)",
  description: `Computed on the server only; nothing is reserved. ${COUPON_ERRORS} The same checks run again, with the coupon locked, when the payment starts.`,
  security: bearer,
  request: { body: { required: true, content: { "application/json": { schema: QuoteBodySchema } } } },
  responses: {
    200: ok(QuoteSchema, "The quote."),
    400: legacy("Invalid input or a coupon problem (see `code`)."),
    ...authErrors,
    404: legacy("Plan not found or inactive."),
  },
});

/* -------------------------------- Admin -------------------------------- */

const couponFields = {
  description: z.string().trim().max(200).nullable().optional(),
  percentOff: z.number().int().min(1).max(100).nullable().optional(),
  amountOff: z.number().int().min(1).max(10_000_000).nullable().optional(),
  startsAt: z.coerce.date().optional().openapi({ type: "string", format: "date-time", description: "Default: now." }),
  endsAt: z.coerce.date().nullable().optional().openapi({ type: "string", format: "date-time" }),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional().openapi({ description: "Total uses; null = unlimited." }),
  perUserLimit: z.number().int().min(1).max(1000).optional().openapi({ description: "Default 1." }),
  appliesToAllPlans: z.boolean().optional(),
  planIds: z.array(id).max(100).optional().openapi({ description: "Eligible packages when not for all plans." }),
  isActive: z.boolean().optional(),
};
export const CreateCouponSchema = registry.register("CreateCouponRequest", z.object({ code: CouponCode, ...couponFields }));
export const UpdateCouponSchema = registry.register("UpdateCouponRequest", z.object({ code: CouponCode.optional(), ...couponFields }));

const CouponSchema = registry.register(
  "Coupon",
  z.looseObject({
    id: z.string(),
    code: z.string(),
    description: z.string().nullable(),
    percentOff: z.number().int().nullable(),
    amountOff: z.number().int().nullable(),
    startsAt: isoDate,
    endsAt: isoDate.nullable(),
    isActive: z.boolean(),
    maxRedemptions: z.number().int().nullable(),
    perUserLimit: z.number().int(),
    appliesToAllPlans: z.boolean(),
    plans: z.array(z.object({ id: z.string(), name: z.string() })),
    redeemed: z.number().int(),
    reserved: z.number().int().openapi({ description: "Reserved by payments still pending." }),
  })
);
const RedemptionSchema = z.object({
  id: z.string(),
  status: z.enum(["RESERVED", "REDEEMED", "RELEASED"]),
  discountKes: z.number().int(),
  createdAt: isoDate,
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  payment: z.object({ id: z.string(), status: z.string(), amount: z.number().int(), createdAt: isoDate }),
});
const IdParam = z.object({ id: z.string() });
const adminPath = (method: "get" | "post" | "patch" | "delete", path: string, summary: string, description: string, extra: Record<string, unknown>) =>
  registry.registerPath({ method, path, tags: ["Coupons"], summary, description: `${description} Requires \`MANAGE_PACKAGES\`.`, security: bearer, ...extra } as never);

adminPath("get", "/api/admin/coupons", "All coupons", "With eligible plans and usage counts.", { responses: { 200: ok(z.array(CouponSchema), "Coupons."), ...authErrors } });
adminPath("post", "/api/admin/coupons", "Create a coupon (audited)", "Exactly one of `percentOff` (1–100) or `amountOff` (≥ 1). Without `appliesToAllPlans`, at least one plan. 409 `COUPON_CODE_TAKEN`.", {
  request: { body: { required: true, content: { "application/json": { schema: CreateCouponSchema } } } },
  responses: { 201: ok(CouponSchema, "Created."), 400: legacy("Invalid coupon."), ...authErrors, 409: legacy("Code already used.") },
});
adminPath("get", "/api/admin/coupons/{id}", "One coupon", "", { request: { params: IdParam }, responses: { 200: ok(CouponSchema, "The coupon."), ...authErrors, 404: legacy("Not found.") } });
adminPath("patch", "/api/admin/coupons/{id}", "Edit a coupon (audited)", "Once a coupon has been used (reserved or redeemed), its code and discount cannot change (409 `COUPON_IN_USE`); dates, limits, plans, description and active state can.", {
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: UpdateCouponSchema } } } },
  responses: { 200: ok(CouponSchema, "Updated."), 400: legacy("Invalid coupon."), ...authErrors, 404: legacy("Not found."), 409: legacy("In use, or code taken.") },
});
adminPath("post", "/api/admin/coupons/{id}/deactivate", "Deactivate a coupon (audited)", "It can no longer be quoted or used; reserved payments in flight complete normally.", {
  request: { params: IdParam },
  responses: { 200: ok(CouponSchema, "Deactivated."), ...authErrors, 404: legacy("Not found.") },
});
adminPath("delete", "/api/admin/coupons/{id}", "Delete an unused coupon (audited)", "Only a coupon that was never used; otherwise 409 `COUPON_IN_USE` (deactivate it instead).", {
  request: { params: IdParam },
  responses: { 200: ok(z.object({ message: z.string() }), "Deleted."), ...authErrors, 404: legacy("Not found."), 409: legacy("Has redemptions.") },
});
adminPath("get", "/api/admin/coupons/{id}/redemptions", "A coupon's redemptions", "Newest first, with the user and the payment.", {
  request: { params: IdParam },
  responses: { 200: ok(z.array(RedemptionSchema), "Redemptions."), ...authErrors, 404: legacy("Not found.") },
});
