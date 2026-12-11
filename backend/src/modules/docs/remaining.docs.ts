// backend/src/modules/docs/remaining.docs.ts — OpenAPI documentation of every remaining mounted
// route (T-039e, A-41). Each entry states purpose, authentication/authorisation, parameters, body,
// responses and errors. Path parameters are derived from the path. These endpoints keep their
// existing response bodies; a response is described in prose where its shape is not yet modelled.
//
// T-039f (R-H10): these tables are also the request validation of these routes. Every operation is
// exported in REMAINING_OPS and checked by lib/http/remainingContracts.ts before its router runs:
// path parameters bounded, the documented query and body validated (every string and array has a
// limit, test-enforced) and unknown keys stripped. Presence of a field stays the handler's check
// (the body and query are validated as partial), so existing messages are unchanged; rejections keep
// the endpoint's historical error key (`errKey`).
import { bearerAuth, LegacyErrorSchema, registry, z } from "../../lib/openapi/registry";

type Auth = "public" | "optional" | "token" | "member" | { permission: string } | { roles: string[] };
type Op = {
  m: "get" | "post" | "put" | "patch" | "delete";
  p: string;
  summary: string;
  description?: string;
  auth: Auth;
  query?: z.ZodObject;
  body?: z.ZodType;
  multipart?: z.ZodType;
  ok?: 200 | 201;
  okDesc?: string;
  okSchema?: z.ZodType;
  errors?: number[];
  /** Historical key of this endpoint's 400 bodies (default `message`). */
  errKey?: "message" | "error";
  /** Already validated by its own route middleware (legacyValidate), so not checked again. */
  validatedInRoute?: true;
};

/** Every operation documented here, for request validation (T-039f). */
export const REMAINING_OPS: Op[] = [];

const ERR: Record<number, string> = {
  400: "Invalid or missing input.",
  401: "Missing, invalid, expired or revoked token.",
  403: "Not allowed: the account is banned, or lacks the required role or permission.",
  404: "Not found.",
  409: "Conflict with the current state.",
  413: "File too large.",
  415: "File type not accepted (checked by content).",
  429: "Too many requests (`RATE_LIMITED`).",
};

function authText(a: Auth): string {
  if (a === "public") return "Public.";
  if (a === "optional") return "Public; a signed-in caller's token is used when present.";
  if (a === "token") return "Signed-in users (bearer token).";
  if (a === "member") return "Signed-in, not banned users.";
  if ("permission" in a) return `Requires the \`${a.permission}\` permission (SUPER_ADMIN always passes).`;
  return `Roles: ${a.roles.join(", ")} (database role, T-031).`;
}

function register(tag: string, ops: Op[]) {
  for (const op of ops) {
    REMAINING_OPS.push(op);
    const params = [...op.p.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]);
    const secured = op.auth !== "public" && op.auth !== "optional";
    const errors = new Set<number>([...(op.errors ?? []), ...(secured ? [401, 403] : []), ...(params.length ? [404] : [])]);
    const responses: Record<string, unknown> = {
      [op.ok ?? 200]: {
        description: op.okDesc ?? "Success.",
        content: { "application/json": { schema: op.okSchema ?? z.unknown() } },
      },
    };
    for (const code of [...errors].sort()) responses[code] = { description: ERR[code], content: { "application/json": { schema: LegacyErrorSchema } } };
    registry.registerPath({
      method: op.m,
      path: op.p,
      tags: [tag],
      summary: op.summary,
      description: [op.description, authText(op.auth)].filter(Boolean).join(" "),
      ...(secured || op.auth === "optional" ? { security: secured ? [{ [bearerAuth.name]: [] }] : [{ [bearerAuth.name]: [] }, {}] } : {}),
      request: {
        ...(params.length ? { params: z.object(Object.fromEntries(params.map((n) => [n, z.string()]))) } : {}),
        ...(op.query ? { query: op.query } : {}),
        ...(op.body ? { body: { required: true, content: { "application/json": { schema: op.body } } } } : {}),
        ...(op.multipart ? { body: { required: true, content: { "multipart/form-data": { schema: op.multipart } } } } : {}),
      },
      responses,
    } as Parameters<typeof registry.registerPath>[0]);
  }
}

/** A bounded string (T-039f): every string field has a limit. */
const t = (max: number) => z.string().max(max, { message: `Must be at most ${max.toLocaleString("en-GB")} characters.` });
const str = (ex?: string, max = 200) => (ex ? t(max).openapi({ example: ex }) : t(max));
/** Numeric query values (page, perPage, take, skip, limit) arrive as strings. */
const qNum = t(12);
const idList = (max = 5000) => z.array(t(128)).max(max);
const file = z.object({ file: z.string().openapi({ format: "binary" }) });
const roles = z.array(z.enum(["ADMIN", "LISTER", "RENTER", "SUPER_ADMIN", "AGENT", "EDITOR"])).max(6);
const permissions = z.array(t(64)).max(200).openapi({ description: "Permission names, e.g. MANAGE_USERS." });
const ADMINS = { roles: ["ADMIN", "SUPER_ADMIN"] };
const EDITORS = { roles: ["EDITOR", "ADMIN", "SUPER_ADMIN"] };
const audience = z.object({ roles: roles.optional(), userIds: idList().optional(), onlySubscribed: z.boolean().optional() });

/* --------------------------------- Users --------------------------------- */
register("Users", [
  { m: "get", p: "/api/users", summary: "List users (user administration)", description: "Search by name/email (`q`) and role. Admin accounts are listed only to a SUPER_ADMIN (T-030, T-032).", auth: { permission: "MANAGE_USERS" }, query: z.object({ q: t(200).optional(), role: t(30).optional() }) },
  { m: "patch", p: "/api/users/{id}", summary: "Update my profile", description: "Only the caller's own profile (`id` must be the caller). Name (1–120 characters) and a Kenyan mobile number, stored as 2547XXXXXXXX (T-042).", auth: "member", body: z.object({ name: str("Jane Wanjiku", 120).optional(), phone: str("0712345678", 30).optional() }), errors: [400] },
]);

export const ChangePasswordBodySchema = registry.register(
  "ChangePasswordRequest",
  z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(10).max(200).openapi({ description: "At least 10 characters (D-38)." }) })
);
/** W4-B9 (U-26): `json` feeds the Reports screen preview (the controller has always supported it). */
const ExportQuery = z.object({ format: z.enum(["csv", "xlsx", "json"]).optional() });

export const DeactivateBodySchema = registry.register("DeactivateAccountRequest", z.object({ password: z.string().min(1).max(200) }));
register("Users", [
  { m: "post", p: "/api/users/me/password", summary: "Change my password", description: "Needs the current password; the new one needs at least 10 characters (D-38). Ends every other session (T-031) and returns a fresh token for this one.", auth: "member", validatedInRoute: true, body: ChangePasswordBodySchema, okSchema: z.object({ message: z.string(), token: z.string() }), errors: [400] },
  { m: "post", p: "/api/users/me/deactivate", summary: "Deactivate my account (D-39)", description: "Needs the password. Unpublishes the caller's listings (allowances are not returned), blocks sign-in and ends every session. Only an admin can reactivate the account.", auth: "member", validatedInRoute: true, body: DeactivateBodySchema, okSchema: z.object({ message: z.string(), unpublished: z.number().int() }), errors: [400] },
]);

/* ---------------------------- Access control ---------------------------- */
register("Access control", [
  { m: "get", p: "/api/access/roles", summary: "Role definitions (RBAC)", auth: { permission: "EDIT_ROLE_DEFINITIONS" } },
  { m: "post", p: "/api/access/roles", summary: "Create a role definition", auth: { permission: "EDIT_ROLE_DEFINITIONS" }, body: z.object({ name: str("Support", 80), description: t(500).optional(), permissions: permissions.optional() }), errors: [400, 409] },
  { m: "put", p: "/api/access/roles/{idOrName}", summary: "Edit a role definition's description and permissions", auth: { permission: "EDIT_ROLE_DEFINITIONS" }, body: z.object({ description: t(500).optional(), permissions }) },
  { m: "delete", p: "/api/access/roles/{idOrName}", summary: "Delete a role definition (SUPER_ADMIN definition protected)", auth: { permission: "EDIT_ROLE_DEFINITIONS" } },
  { m: "post", p: "/api/access/users/{id}/roles", summary: "Attach a role definition to a user (audited)", description: "Admin and super-admin accounts: SUPER_ADMIN only (T-030).", auth: { permission: "EDIT_ROLE_DEFINITIONS" }, body: z.object({ role: str("Support", 80) }), errors: [400] },
  { m: "delete", p: "/api/access/users/{id}/roles", summary: "Detach a role definition from a user (audited)", auth: { permission: "EDIT_ROLE_DEFINITIONS" }, body: z.object({ role: t(80) }), errors: [400] },
  { m: "get", p: "/api/access/users/{id}/overrides", summary: "A user's permission overrides", auth: { permission: "EDIT_ROLE_DEFINITIONS" }, okSchema: z.object({ allow: permissions, deny: permissions }) },
  { m: "put", p: "/api/access/users/{id}/overrides", summary: "Replace a user's permission overrides (audited)", description: "Admin and super-admin accounts: SUPER_ADMIN only (T-030).", auth: { permission: "EDIT_ROLE_DEFINITIONS" }, body: z.object({ allow: permissions, deny: permissions }) },
]);

/* ---------------------------------- Admin --------------------------------- */
register("Admin: users", [
  { m: "get", p: "/api/admin/users", summary: "Users for administration", description: "Admin accounts only for a SUPER_ADMIN. Newest first, 1,000 per page by default and at most (`page`, `perPage`); the total is in the `X-Total-Count` header (T-048).", auth: { permission: "MANAGE_USERS" }, query: z.object({ page: qNum.optional(), perPage: qNum.optional() }) },
  { m: "post", p: "/api/admin/users", summary: "Create a user (audited)", description: "Password at least 10 characters (D-38). ADMIN and SUPER_ADMIN roles can only be given by a SUPER_ADMIN (T-030).", auth: { permission: "MANAGE_USERS" }, errKey: "error", body: z.object({ name: t(120).optional(), email: str("new@example.com", 254), role: t(30).optional(), password: str("a-long-pass-phrase") }), errors: [400] },
  { m: "patch", p: "/api/admin/users/{id}/role", summary: "Change a user's role (audited; ends their sessions)", auth: { permission: "MANAGE_USERS" }, body: z.object({ role: str("EDITOR", 30), newRole: t(30).optional().openapi({ description: "Accepted as an alias of `role`." }) }), errors: [400] },
  { m: "patch", p: "/api/admin/users/{id}/reactivate", summary: "Reactivate a self-deactivated account (audited)", description: "Admin and super-admin accounts: SUPER_ADMIN only (T-030). The user's listings stay unpublished until they republish them.", auth: { permission: "MANAGE_USERS" }, errors: [400] },
  { m: "patch", p: "/api/admin/users/{id}/ban", summary: "Ban or unban a user (audited; a ban ends their sessions)", auth: { permission: "MANAGE_USERS" }, body: z.object({ isBanned: z.boolean(), reason: t(500).optional() }) },
  { m: "patch", p: "/api/admin/users/{id}/password", summary: "Set a user's password (audited; ends their sessions)", auth: { permission: "MANAGE_USERS" }, body: z.object({ newPassword: str("a-long-pass-phrase"), reason: t(500).optional() }), errors: [400] },
  { m: "post", p: "/api/admin/users/{id}/impersonate", summary: "Sign in as another user for 30 minutes (audited)", description: "Not for admin or super-admin targets unless the caller is a SUPER_ADMIN (T-030).", auth: { permission: "IMPERSONATE_USER" }, okSchema: z.object({ token: z.string() }) },
  { m: "post", p: "/api/admin/users/impersonate/return", summary: "End impersonation and get the admin's own token back (audited)", auth: "member", errKey: "error", okSchema: z.object({ token: z.string() }), errors: [400] },
  { m: "get", p: "/api/admin/users/search", summary: "Find users for the broadcast picker", auth: { permission: "SEND_ANNOUNCEMENTS" }, query: z.object({ q: t(200) }) },
  { m: "get", p: "/api/admin/rbac/effective/{userId}", summary: "A user's effective permissions", auth: { permission: "MANAGE_USERS" } },
  { m: "get", p: "/api/admin/rbac/self-test/{userId}", summary: "Explain how a user's permissions are derived", auth: { permission: "MANAGE_USERS" } },
]);

register("Admin: platform", [
  { m: "get", p: "/api/admin/settings", summary: "Platform settings", auth: { permission: "MANAGE_SETTINGS" } },
  { m: "put", p: "/api/admin/settings", summary: "Update platform settings", auth: { permission: "MANAGE_SETTINGS" }, errKey: "error", body: z.object({ brandName: t(120).optional(), supportEmail: t(254).optional(), config: z.record(t(100), z.unknown()).optional() }) },
  { m: "get", p: "/api/audit", summary: "Audit log", description: "Newest first; `take` 1–200 (default 25).", auth: { permission: "VIEW_SYSTEM_LOGS" }, errKey: "error", query: z.object({ take: qNum.optional(), skip: qNum.optional(), action: t(100).optional(), actorId: t(128).optional(), targetType: t(100).optional(), targetId: t(128).optional(), from: t(40).optional(), to: t(40).optional() }) },
  { m: "get", p: "/api/admin/exports/users", summary: "Export users (CSV, XLSX or JSON for the on-screen preview)", auth: { permission: "EXPORT_DATA" }, query: ExportQuery, okDesc: "A file download." },
  { m: "get", p: "/api/admin/exports/listings", summary: "Export listings (CSV or XLSX)", auth: { permission: "EXPORT_DATA" }, query: ExportQuery, okDesc: "A file download." },
  { m: "get", p: "/api/admin/exports/payments", summary: "Export payments (CSV or XLSX)", auth: { permission: "EXPORT_DATA" }, query: ExportQuery, okDesc: "A file download." },
  { m: "get", p: "/api/admin/exports/subscriptions", summary: "Export packages held (CSV or XLSX)", auth: { permission: "EXPORT_DATA" }, query: ExportQuery, okDesc: "A file download." },
  { m: "get", p: "/api/admin/exports/audit", summary: "Export the audit log (CSV or XLSX)", description: "Same permission as reading the audit log (R-M20).", auth: { permission: "VIEW_SYSTEM_LOGS" }, query: ExportQuery, okDesc: "A file download." },
]);

register("Admin: listings", [
  { m: "patch", p: "/api/admin/properties/{id}", summary: "Moderate or edit any listing (audited)", description: "Status, featured flag and every listing field; `reason` is recorded. When the listing is PUBLISHED after the edit the A-46 rules apply (400 `LISTING_QUALITY` or `INCOMPLETE_LISTING`); unknown unit types are always refused; taking a listing offline is always allowed (W3-0b).", auth: { permission: "APPROVE_LISTINGS" }, body: z.object({
      title: t(200).optional(),
      location: t(200).optional(),
      description: t(10_000).optional(),
      status: t(30).optional().openapi({ description: "DRAFT, PUBLISHED or UNPUBLISHED." }),
      featured: z.union([z.boolean(), z.enum(["true", "false"])]).optional(),
      area: t(100).nullable().optional(),
      county: t(100).nullable().optional(),
      constituency: t(100).nullable().optional(),
      ward: t(100).nullable().optional(),
      units: z.array(z.record(t(40), z.unknown())).max(50).optional(),
      images: z.array(z.record(t(40), z.unknown())).max(30).optional(),
      amenities: z.union([t(2000), z.array(t(100)).max(100)]).optional(),
      reason: t(500).optional(),
    }), errors: [400] },
  { m: "delete", p: "/api/admin/properties/{id}", summary: "Archive any listing (audited, D-36)", description: "The listing is archived, not deleted: hidden from the site and the lister, allowances released, record and photos kept.", auth: { permission: "APPROVE_LISTINGS" }, body: z.object({ reason: t(500).optional() }) },
  { m: "post", p: "/api/admin/properties/{id}/images", summary: "Add a photo to any listing", auth: { permission: "APPROVE_LISTINGS" }, multipart: file, ok: 201, errors: [400, 415] },
  { m: "delete", p: "/api/admin/properties/{id}/images/{imageId}", summary: "Remove a photo from any listing", auth: { permission: "APPROVE_LISTINGS" } },
]);

register("Admin: announcements", [
  { m: "post", p: "/api/admin/broadcasts/send", summary: "Send an announcement in-app and/or by email", auth: { permission: "SEND_ANNOUNCEMENTS" }, body: z.object({ subject: t(200).optional(), content: str("Scheduled maintenance tonight.", 10_000), channels: z.object({ inApp: z.boolean().optional(), email: z.boolean().optional() }), audience }), errors: [400] },
  { m: "get", p: "/api/admin/broadcasts/history", summary: "Past announcements", auth: { permission: "SEND_ANNOUNCEMENTS" } },
]);

/* ----------------------------- Notifications ----------------------------- */
register("Notifications", [
  { m: "get", p: "/api/notifications/mine", summary: "My notifications", auth: "member", query: z.object({ includeRead: z.enum(["true", "false"]).optional() }) },
  { m: "get", p: "/api/notifications/unread-count", summary: "My unread notification count", auth: "member" },
  { m: "post", p: "/api/notifications/{id}/read", summary: "Mark a notification as read", auth: "member" },
  { m: "post", p: "/api/notifications/broadcast", summary: "Create an in-app notification for an audience", auth: ADMINS, body: z.object({ title: t(200).optional(), body: str("Welcome to CribSpot!", 5000), link: t(2048).optional(), audience: audience.optional() }), errors: [400] },
  { m: "post", p: "/api/notifications/broadcast/newsletter", summary: "Email a templated newsletter", auth: ADMINS, body: z.object({ subject: t(200), title: t(200), intro: t(10_000), audience: audience.optional() }), errors: [400] },
  { m: "post", p: "/api/notifications/broadcast/raw", summary: "Email raw HTML to an audience or a list", auth: ADMINS, body: z.object({ subject: t(200), html: t(200_000), to: z.array(t(254)).max(5000).optional(), audience: audience.optional() }), errors: [400] },
  { m: "post", p: "/api/notifications/test", summary: "Send a test email", auth: ADMINS, body: z.object({ to: t(254).optional() }) },
]);

/* ------------------------- Agents, alerts, amenities ------------------------- */
const agentBody = z.object({ name: t(120).optional(), location: str("Westlands", 120).optional(), dailyFee: z.number().min(0).max(10_000_000).nullable().optional(), phone: t(30).optional(), whatsapp: z.boolean().optional(), bio: t(5000).optional() });
register("Agents", [
  { m: "get", p: "/api/agents", summary: "Approved agents", auth: "public", query: z.object({ location: t(120).optional(), page: qNum.optional(), perPage: qNum.optional() }) },
  { m: "get", p: "/api/agents/{id}", summary: "An agent's public profile", auth: "public" },
  { m: "get", p: "/api/agents/me/profile", summary: "My agent profile", auth: { roles: ["AGENT"] } },
  { m: "post", p: "/api/agents", summary: "Create or replace my agent profile", auth: { roles: ["AGENT"] }, body: agentBody },
  { m: "patch", p: "/api/agents/me", summary: "Update my agent profile", auth: { roles: ["AGENT"] }, body: agentBody },
  { m: "patch", p: "/api/agents/{id}/status", summary: "Approve or reject an agent profile", auth: ADMINS, body: z.object({ status: str("APPROVED", 30) }), errors: [400] },
]);
export const NewsletterSubscribeBodySchema = registry.register(
  "NewsletterSubscribeRequest",
  z.object({
    email: z.string().trim().email().max(254).openapi({ example: "me@example.com" }),
    interest: z.enum(["for-sale"]).optional().openapi({ description: "W5 CF-2: tag the address with an interest (\"for-sale\": tell me when homes for sale arrive)." }),
  })
);
export const ConsentTokenBodySchema = registry.register("ConsentTokenRequest", z.object({ token: z.string().min(16).max(200) }));
export const CreateAlertBodySchema = registry.register(
  "CreateAlertRequest",
  z
    .object({
      email: z.string().trim().email({ message: "Please enter a valid email address." }).max(254, { message: "Please enter a valid email address." }).openapi({ example: "me@example.com" }),
      location: z.string().trim().max(120, { message: "The location can be up to 120 characters." }).optional().openapi({ example: "Kilimani" }),
      minPrice: z.coerce.number({ message: "Enter the minimum rent in whole shillings." }).int({ message: "Enter the minimum rent in whole shillings." }).min(0).max(100_000_000).optional(),
      maxPrice: z.coerce.number({ message: "Enter the maximum rent in whole shillings." }).int({ message: "Enter the maximum rent in whole shillings." }).min(0).max(100_000_000).optional(),
      propertyType: z.string().trim().max(60).optional(),
    })
    .refine((b) => b.minPrice == null || b.maxPrice == null || b.minPrice <= b.maxPrice, { message: "Minimum rent must be less than maximum rent.", path: ["minPrice"] })
);
export const AlertSendBodySchema = registry.register(
  "AlertSendRequest",
  z.object({ location: z.string().trim().min(1).max(120).openapi({ example: "Kilimani" }), message: z.string().trim().min(1).max(2000) })
);
const unsubscribeQuery = z.object({ token: t(200).optional().openapi({ description: "Alternative to the body, for RFC 8058 one-click unsubscribe from mail clients." }) });
const consentOk = z.object({ message: z.string() });
register("Newsletter", [
  { m: "post", p: "/api/newsletter/subscribe", summary: "Ask to subscribe to the newsletter (double opt-in, D-34)", description: "Sends a confirmation link valid for 48 hours. The answer is the same whatever the state of the address (no enumeration); nothing is sent to an address that is already subscribed. An optional `interest` (\"for-sale\") is recorded on the address (W5 CF-2). Rate-limited per IP.", auth: "public", validatedInRoute: true, body: NewsletterSubscribeBodySchema, okSchema: consentOk, errors: [400, 429] },
  { m: "post", p: "/api/newsletter/confirm", summary: "Confirm a newsletter subscription", description: "With the token from the confirmation email. 400 `INVALID_OR_EXPIRED` when the token is unknown, used or expired.", auth: "public", validatedInRoute: true, body: ConsentTokenBodySchema, okSchema: consentOk, errors: [400] },
  { m: "post", p: "/api/newsletter/unsubscribe", summary: "Unsubscribe from the newsletter", description: "Idempotent. The token comes from the unsubscribe link in every newsletter email (body or `token` query).", auth: "public", query: unsubscribeQuery, body: ConsentTokenBodySchema.partial(), okSchema: consentOk, errors: [400, 404] },
]);
register("Alerts", [
  { m: "post", p: "/api/alerts", summary: "Ask for new-listing alerts (double opt-in, D-34)", description: "Creates an unconfirmed alert and emails a confirmation link valid for 48 hours; nothing else is sent until it is confirmed. Rate-limited per IP.", auth: "optional", validatedInRoute: true, body: CreateAlertBodySchema, ok: 201, okSchema: z.object({ message: z.string(), alert: z.object({ id: z.string(), location: z.string().nullable() }).passthrough() }), errors: [400, 429] },
  { m: "post", p: "/api/alerts/confirm", summary: "Confirm an alert", description: "With the token from the confirmation email. 400 `INVALID_OR_EXPIRED` when the token is unknown, used or expired.", auth: "public", validatedInRoute: true, body: ConsentTokenBodySchema, okSchema: consentOk, errors: [400] },
  { m: "post", p: "/api/alerts/unsubscribe", summary: "Stop an alert", description: "Idempotent. The token comes from the unsubscribe link in every alert email (body or `token` query).", auth: "public", query: unsubscribeQuery, body: ConsentTokenBodySchema.partial(), okSchema: consentOk, errors: [400, 404] },
  { m: "get", p: "/api/alerts", summary: "Alert subscriptions (admin)", description: "Newest first, 100 per page by default, at most 500 (`page`, `perPage`); total in `X-Total-Count`. Each row has a `status` (PENDING, CONFIRMED, UNSUBSCRIBED); tokens are never returned.", auth: { permission: "MANAGE_USERS" }, query: z.object({ page: qNum.optional(), perPage: qNum.optional() }) },
  { m: "post", p: "/api/alerts/send", summary: "Email the confirmed alerts of a location (admin, audited)", description: "One email per confirmed, not unsubscribed address for the location (case-insensitive), each with its own unsubscribe link and header. 404 when there is none. Audited `ALERTS_SENT` (counts only).", auth: { permission: "MANAGE_USERS" }, validatedInRoute: true, body: AlertSendBodySchema, okSchema: z.object({ message: z.string(), recipients: z.number().int(), failed: z.number().int() }), errors: [400] },
]);
register("Amenities", [
  { m: "get", p: "/api/amenities", summary: "All amenities", auth: "public" },
  { m: "post", p: "/api/amenities", summary: "Add an amenity", auth: "member", body: z.object({ name: str("Borehole", 80) }), ok: 201, errors: [400, 409] },
]);

/* -------------------------------- Analytics -------------------------------- */
register("Analytics", [
  {
    m: "get",
    p: "/api/analytics/summary",
    summary: "Headline platform numbers",
    description: "Server-side aggregates over ALL rows (T-041): money from SUCCESS payments only; `managed` users exclude ADMIN and SUPER_ADMIN.",
    auth: { permission: "VIEW_ANALYTICS" },
    okSchema: z.looseObject({
      users: z.looseObject({ total: z.number().int(), active: z.number().int(), banned: z.number().int(), admins: z.number().int(), managed: z.number().int(), listers: z.number().int(), renters: z.number().int(), roles: z.record(z.string(), z.number().int()) }),
      listings: z.looseObject({ total: z.number().int(), published: z.number().int(), drafts: z.number().int(), unpublished: z.number().int(), needsAttention: z.number().int(), featured: z.number().int(), byStatus: z.record(z.string(), z.number().int()) }),
      payments: z.looseObject({ totalAmountKes: z.number().openapi({ description: "Sum of SUCCESS payments, KES." }), totalAmount: z.number(), count: z.number().int(), successCount: z.number().int(), byStatus: z.record(z.string(), z.number().int()) }),
      subscriptions: z.looseObject({ active: z.number().int(), expired: z.number().int(), expiringSoon: z.number().int() }),
      revenue: z.object({ packagesKes: z.number().int(), feesKes: z.number().int(), totalKes: z.number().int() }).openapi({ description: "W6 (OD-6): CribSpot revenue only — package payments (SUCCESS) and processing fees earned (ledger 4100)." }),
      guestFunds: z
        .object({ heldKes: z.number().int(), pendingHostKes: z.number().int(), availableHostKes: z.number().int(), inWithdrawalKes: z.number().int(), refundsPayableKes: z.number().int(), suspenseKes: z.number().int(), feePendingKes: z.number().int() })
        .openapi({ description: "W6 (OD-6): guest money CribSpot holds for hosts and guests (ledger 1100 and 2xxx). Never revenue." }),
    }),
  },
  { m: "get", p: "/api/analytics/revenue", summary: "CribSpot revenue by month", description: "W6 (OD-6): `total` = `packages` (SUCCESS package payments) + `fees` (processing fees earned, ledger 4100). Guest funds held for hosts are never included.", auth: { permission: "VIEW_ANALYTICS" } },
  { m: "get", p: "/api/analytics/distribution/county", summary: "Listings per county", auth: { permission: "VIEW_ANALYTICS" } },
  { m: "get", p: "/api/analytics/subscriptions/status", summary: "Packages by status", auth: { permission: "VIEW_ANALYTICS" } },
]);

/* ---------------------------------- Blog ---------------------------------- */
const blogBody = z.object({
  title: str("Finding a home in Nairobi"),
  slug: t(200).optional(),
  coverImage: t(2048).nullable().optional(),
  excerpt: t(1000).nullable().optional(),
  contentFormat: t(20).optional().openapi({ description: "TIPTAP or EDITORJS (case-insensitive)." }),
  contentJson: z.unknown().optional().openapi({ description: "Editor document; the HTML is generated and sanitised by the server (T-034). The request body is limited to 100 KB." }),
  seoTitle: t(300).nullable().optional(),
  seoDesc: t(500).nullable().optional(),
  seoKeywords: t(500).nullable().optional(),
  published: z.boolean().optional(),
});
const nameBody = z.object({ name: str("Renting tips", 80) });
const termQuery = z.object({ q: t(200).optional(), search: t(200).optional(), limit: qNum.optional() });
register("Blog", [
  { m: "get", p: "/api/blogs", summary: "Blog posts", description: "Published posts for the public; editors may ask for drafts with `status=draft|all`, and admins and editors for the Trash with `status=trash` (D-35). Trashed posts appear in no other view.", auth: "optional", query: z.object({ page: qNum.optional(), perPage: qNum.optional(), search: t(200).optional(), status: t(20).optional(), categoryId: t(128).optional(), tagId: t(128).optional(), sort: t(20).optional(), includeUnpublished: t(5).optional() }) },
  { m: "get", p: "/api/blogs/latest", summary: "Latest published posts", auth: "public", query: z.object({ limit: qNum.optional() }) },
  { m: "get", p: "/api/blogs/check-slug", summary: "Is a slug free?", auth: "public", query: z.object({ slug: t(200), excludeId: t(128).optional() }) },
  { m: "get", p: "/api/blogs/slug/{slug}", summary: "A post by slug (HTML sanitised)", auth: "public" },
  { m: "get", p: "/api/blogs/{id}", summary: "A post by id (HTML sanitised)", description: "Unpublished and trashed posts (D-35) are visible only to editors and admins (404 for everyone else).", auth: "optional" },
  { m: "post", p: "/api/blogs", summary: "Create a post", auth: EDITORS, body: blogBody, ok: 201, errors: [400] },
  { m: "put", p: "/api/blogs/{id}", summary: "Edit a post", description: "Publishing a post that is in Trash → 409 `BLOG_IN_TRASH`.", auth: EDITORS, body: blogBody.partial(), errors: [409] },
  { m: "delete", p: "/api/blogs/{id}", summary: "Move a post to Trash, or delete it permanently", description: "Without `hard=1`: same as `POST /api/blogs/{id}/trash`. With `hard=1`: permanent, audited, and only for a post already in Trash (409 `BLOG_NOT_IN_TRASH` otherwise).", auth: ADMINS, query: z.object({ hard: z.enum(["1"]).optional() }), errors: [409] },
  { m: "post", p: "/api/blogs/{id}/trash", summary: "Move a post to Trash (D-35)", description: "Soft delete: sets `deletedAt` and unpublishes the post. Idempotent; audited.", auth: ADMINS, okSchema: z.object({ message: z.string(), blog: z.object({ id: z.string(), deletedAt: z.string().nullable(), published: z.boolean() }) }) },
  { m: "post", p: "/api/blogs/{id}/restore", summary: "Restore a post from Trash (D-35)", description: "Clears `deletedAt`; the post comes back as a draft. Idempotent; audited.", auth: ADMINS, okSchema: z.object({ message: z.string(), blog: z.object({ id: z.string(), deletedAt: z.string().nullable(), published: z.boolean() }) }) },
  { m: "post", p: "/api/blogs/{id}/duplicate", summary: "Copy a post as a draft", auth: EDITORS },
  { m: "get", p: "/api/blogs/{id}/comments", summary: "A post's approved comments", auth: "public" },
  { m: "post", p: "/api/blogs/{id}/comments", summary: "Comment on a post", description: "Rate-limited (5 per minute).", auth: "member", body: z.object({ content: str("Very helpful, thanks!", 5000) }), ok: 201, errors: [400, 429] },
  { m: "get", p: "/api/blogs/comments", summary: "All comments for moderation", auth: EDITORS, query: z.object({ status: t(20).optional(), blogId: t(128).optional(), q: t(200).optional(), page: qNum.optional(), perPage: qNum.optional() }) },
  { m: "patch", p: "/api/blogs/comments/{commentId}", summary: "Approve or hide a comment", auth: EDITORS, body: z.object({ isApproved: z.boolean().optional(), hidden: z.boolean().optional() }) },
  { m: "delete", p: "/api/blogs/comments/{commentId}", summary: "Delete a comment", auth: ADMINS },
  { m: "get", p: "/api/blogs/tags/all", summary: "All tags", auth: "public" },
  { m: "get", p: "/api/blogs/tags", summary: "Search tags", auth: "public", query: termQuery },
  { m: "post", p: "/api/blogs/tags", summary: "Create a tag", auth: EDITORS, body: nameBody, ok: 201 },
  { m: "patch", p: "/api/blogs/tags/{id}", summary: "Rename a tag", auth: EDITORS, body: nameBody },
  { m: "delete", p: "/api/blogs/tags/{id}", summary: "Delete a tag", auth: ADMINS },
  { m: "get", p: "/api/blogs/categories/all", summary: "All categories", auth: "public" },
  { m: "get", p: "/api/blogs/categories", summary: "Search categories", auth: "public", query: termQuery },
  { m: "post", p: "/api/blogs/categories", summary: "Create a category", auth: EDITORS, body: nameBody, ok: 201 },
  { m: "patch", p: "/api/blogs/categories/{id}", summary: "Rename a category", auth: EDITORS, body: nameBody },
  { m: "delete", p: "/api/blogs/categories/{id}", summary: "Delete a category", auth: ADMINS },
  { m: "get", p: "/api/blogs/{id}/tags", summary: "A post's tags", auth: "public" },
  { m: "post", p: "/api/blogs/{id}/tags", summary: "Replace a post's tags", auth: EDITORS, body: z.object({ tagIds: idList(200) }) },
  { m: "post", p: "/api/blogs/{id}/tags/new", summary: "Create a tag and attach it to the post", auth: EDITORS, body: nameBody },
  { m: "post", p: "/api/blogs/{id}/tags/{tagId}", summary: "Attach a tag to a post", auth: EDITORS },
  { m: "delete", p: "/api/blogs/{id}/tags/{tagId}", summary: "Detach a tag from a post", auth: EDITORS },
  { m: "get", p: "/api/blogs/{id}/categories", summary: "A post's categories", auth: "public" },
  { m: "post", p: "/api/blogs/{id}/categories", summary: "Replace a post's categories", auth: EDITORS, body: z.object({ categoryIds: idList(200) }) },
  { m: "post", p: "/api/blogs/{id}/categories/new", summary: "Create a category and attach it to the post", auth: EDITORS, body: nameBody },
  { m: "post", p: "/api/blogs/{id}/categories/{categoryId}", summary: "Attach a category to a post", auth: EDITORS },
  { m: "delete", p: "/api/blogs/{id}/categories/{categoryId}", summary: "Detach a category from a post", auth: EDITORS },
]);
register("Blog comments (legacy)", [
  { m: "post", p: "/api/comments", summary: "Comment on a post (older endpoint)", auth: "member", body: z.object({ blogId: t(128), content: t(5000), parentId: t(128).optional() }), ok: 201, errors: [400] },
  { m: "get", p: "/api/comments/{blogId}", summary: "A post's comments (older endpoint)", auth: "public" },
  { m: "delete", p: "/api/comments/{id}", summary: "Delete my comment (or any, for admins)", auth: "member" },
]);

/* ------------------------------ CMS media (T-022) ------------------------------ */
const dirQuery = z.object({ dir: z.enum(["blog", "misc"]).optional().openapi({ description: "Default `blog`." }) });
for (const base of ["/api/uploads", "/api/upload"]) {
  const legacy = base === "/api/upload" ? " Alias of /api/uploads." : "";
  register("CMS media", [
    { m: "get", p: base, summary: "List CMS media files", description: `Files in the blog or misc folder; \`q\` filters by name.${legacy}`, auth: EDITORS, query: dirQuery.extend({ q: t(200).optional() }), errors: [400] },
    { m: "post", p: base, summary: "Upload a CMS image", description: `JPEG, PNG, GIF or WebP by content, max 5 MB; the name and extension are chosen by the server.${legacy}`, auth: EDITORS, query: dirQuery, multipart: file, ok: 201, errors: [400, 413, 415] },
    { m: "delete", p: base, summary: "Delete a CMS file", description: `Only files strictly inside the blog or misc folders (T-022).${legacy}`, auth: EDITORS, query: z.object({ path: t(1024) }), errors: [400, 404] },
    { m: "post", p: `${base}/image`, summary: "Upload an image to the misc folder", description: legacy.trim() || undefined, auth: EDITORS, multipart: file, ok: 201, errors: [400, 415] },
    { m: "get", p: `${base}/misc`, summary: "List misc images", description: legacy.trim() || undefined, auth: EDITORS },
    { m: "post", p: `${base}/editor-image`, summary: "Upload an image from the blog editor (Editor.js response shape)", description: legacy.trim() || undefined, auth: EDITORS, multipart: file, errors: [400, 415] },
    { m: "post", p: `${base}/blog-image`, summary: "Upload a blog cover image", description: legacy.trim() || undefined, auth: EDITORS, multipart: file, ok: 201, errors: [400, 415] },
  ]);
}
