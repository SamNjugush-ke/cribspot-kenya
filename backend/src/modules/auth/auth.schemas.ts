// backend/src/modules/auth/auth.schemas.ts — auth contracts (T-012 pilot: login, me; T-039a: the rest).
// These document the EXISTING behaviour of controllers/auth.controller.ts; nothing changes.
import { bearerAuth, ErrorEnvelopeSchema, LegacyErrorSchema, registry, z } from "../../lib/openapi/registry";

export const RoleSchema = z
  .enum(["ADMIN", "LISTER", "RENTER", "SUPER_ADMIN", "AGENT", "EDITOR"])
  .openapi("Role");

export const AuthUserSchema = registry.register(
  "AuthUser",
  z.object({
    id: z.string().openapi({ example: "clx0abc123" }),
    name: z.string().openapi({ example: "Jane Wanjiku" }),
    email: z.string().openapi({ example: "jane@example.com" }),
    role: RoleSchema,
    phone: z.string().nullable().openapi({ example: "254700000000" }),
  })
);

/**
 * Login body. Extra keys are tolerated (the existing endpoint ignores them).
 * Non-empty strings only: exactly what the web app's login form sends.
 */
export const LoginBodySchema = registry.register(
  "LoginRequest",
  z.looseObject({
    email: z.string().min(1).openapi({ example: "jane@example.com" }),
    password: z.string().min(1).openapi({ example: "correct horse battery staple" }),
  })
);

export const LoginResponseSchema = registry.register(
  "LoginResponse",
  z.object({
    message: z.literal("Login successful"),
    token: z.string().openapi({ description: "JWT (HS256) for the `Authorization: Bearer` header." }),
    user: AuthUserSchema,
  })
);

export const MeResponseSchema = registry.register("MeResponse", z.object({ user: AuthUserSchema }));

const json = (schema: z.ZodType, description: string) => ({
  description,
  content: { "application/json": { schema } },
});

registry.registerPath({
  method: "post",
  path: "/api/auth/login",
  tags: ["Auth"],
  summary: "Log in with email and password",
  description:
    "Checks the credentials and returns a JWT plus the user's public profile. The email is matched case-insensitively. " +
    "Accounts that are banned or whose email is not yet verified are refused with a `code`.",
  request: { body: { required: true, content: { "application/json": { schema: LoginBodySchema } } } },
  responses: {
    200: json(LoginResponseSchema, "Logged in."),
    400: {
      description:
        'Missing or empty `email` or `password` (`{ "message": "email and password are required" }`), ' +
        "or a malformed JSON body (E-7 envelope with code `INVALID_JSON`).",
      content: { "application/json": { schema: z.union([LegacyErrorSchema, ErrorEnvelopeSchema]) } },
    },
    401: json(LegacyErrorSchema, "Unknown email or wrong password (`Invalid credentials`)."),
    429: json(LegacyErrorSchema, "Too many failed attempts: from this client (`RATE_LIMITED`; 20 per 15 minutes), or for this account (`ACCOUNT_LOCKED`; 10 failures in 15 minutes lock it for 15 minutes, for known and unknown emails alike, T-053). The password is checked before a banned, unverified or deactivated state is disclosed (403)."),
    403: json(LegacyErrorSchema, "Account banned (`ACCOUNT_BANNED`) or email not verified (`EMAIL_NOT_VERIFIED`)."),
    500: json(LegacyErrorSchema, "Login failed."),
  },
});

registry.registerPath({
  method: "get",
  path: "/api/auth/me",
  tags: ["Auth"],
  summary: "Current user's profile",
  description: "Returns the profile of the user identified by the bearer token. Banned users are refused.",
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: json(MeResponseSchema, "The current user."),
    401: json(LegacyErrorSchema, "Missing, malformed, invalid, expired or revoked (`TOKEN_REVOKED`, T-031) token."),
    403: json(LegacyErrorSchema, "The account is banned."),
    404: json(LegacyErrorSchema, "The user no longer exists."),
    500: json(LegacyErrorSchema, "Failed to load the profile."),
  },
});

/* ------------------------------------------------------------------------------------------
 * T-039a: the remaining auth contracts, plus D-38 (A-43): new and reset passwords need at least
 * 10 characters. Existing passwords are unaffected (login only needs a non-empty string).
 * Error bodies keep the historical `{ message }` shape of these endpoints (SC-9).
 * ------------------------------------------------------------------------------------------ */

export const PASSWORD_MIN = 10;
export const PASSWORD_TOO_SHORT = `Password must be at least ${PASSWORD_MIN} characters.`;
const newPassword = z.string().min(PASSWORD_MIN).max(200).openapi({ description: `At least ${PASSWORD_MIN} characters (D-38).`, example: "a-long-pass-phrase" });
const emailField = z.string().trim().email().max(254).openapi({ example: "jane@example.com" });

export const SignupBodySchema = registry.register(
  "SignupRequest",
  z.looseObject({
    name: z.string().trim().min(1).max(120).openapi({ example: "Jane Wanjiku" }),
    email: emailField,
    password: newPassword,
    phone: z.string().min(1).openapi({ description: "Kenyan mobile number; normalised to 2547XXXXXXXX / 2541XXXXXXXX.", example: "254700000000" }),
    role: z.string().optional().openapi({ description: "`LISTER` or `RENTER`; anything else becomes `RENTER`.", example: "LISTER" }),
  })
);

/** The historical message for a rejected signup body, most specific first. */
export function signupErrorMessage(body: unknown): string {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!b.name || !b.email || !b.password) return "name, email and password are required";
  if (typeof b.password !== "string" || b.password.length < PASSWORD_MIN) return PASSWORD_TOO_SHORT;
  if (!emailField.safeParse(b.email).success) return "Please enter a valid email address.";
  return "name, email and password are required";
}

export const SignupResponseSchema = registry.register(
  "SignupResponse",
  z.object({
    message: z.string(),
    mailSent: z.boolean().openapi({ description: "Whether the confirmation email could be sent." }),
    user: AuthUserSchema,
  })
);

export const EmailOnlyBodySchema = registry.register(
  "EmailOnlyRequest",
  z.looseObject({ email: z.string().trim().min(1).openapi({ example: "jane@example.com" }) })
);

export const ResetPasswordBodySchema = registry.register(
  "ResetPasswordRequest",
  z.looseObject({
    token: z.string().trim().min(1).openapi({ description: "The token from the reset link." }),
    password: newPassword,
  })
);

export function resetErrorMessage(body: unknown): string {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!b.token || !b.password) return "token and password are required";
  return PASSWORD_TOO_SHORT;
}

export const VerifyEmailQuerySchema = z.object({
  token: z.string().trim().min(1).openapi({ description: "The token from the confirmation link." }),
});

const MessageSchema = registry.register("MessageResponse", z.object({ message: z.string() }));
const OkMessageSchema = registry.register("OkMessageResponse", z.object({ ok: z.literal(true), message: z.string() }));
const tooMany = json(LegacyErrorSchema, "Too many requests from this client (`RATE_LIMITED`).");

registry.registerPath({
  method: "post",
  path: "/api/auth/signup",
  tags: ["Auth"],
  summary: "Create an account (lister or renter)",
  description:
    "Creates an unverified account and emails a confirmation link. Only `LISTER` and `RENTER` can sign up; any other role becomes `RENTER`. " +
    `Passwords need at least ${PASSWORD_MIN} characters (D-38). Rate-limited (10 per 15 minutes per client).`,
  request: { body: { required: true, content: { "application/json": { schema: SignupBodySchema } } } },
  responses: {
    201: json(SignupResponseSchema, "Account created; confirm the email before signing in."),
    400: json(LegacyErrorSchema, "Missing fields, a password shorter than 10 characters, an invalid email or phone, or the email/phone is already in use."),
    429: tooMany,
    500: json(LegacyErrorSchema, "Signup failed."),
  },
});

registry.registerPath({
  method: "get",
  path: "/api/auth/verify-email",
  tags: ["Auth"],
  summary: "Confirm an email address",
  description: "Confirms the account email with the token from the confirmation link (valid 30 minutes, single use).",
  request: { query: VerifyEmailQuerySchema },
  responses: {
    200: json(OkMessageSchema, "Email confirmed."),
    400: json(LegacyErrorSchema, "Missing, invalid or expired token."),
    500: json(LegacyErrorSchema, "Verification failed."),
  },
});

registry.registerPath({
  method: "post",
  path: "/api/auth/resend-verification",
  tags: ["Auth"],
  summary: "Send a new confirmation link",
  description:
    "Always answers the same way whether or not the email belongs to an account (T-032); a link is sent only to an existing, unconfirmed, not banned account. Rate-limited.",
  request: { body: { required: true, content: { "application/json": { schema: EmailOnlyBodySchema } } } },
  responses: { 200: json(MessageSchema, "Generic acknowledgement."), 400: json(LegacyErrorSchema, "`email is required`."), 429: tooMany },
});

registry.registerPath({
  method: "post",
  path: "/api/auth/forgot-password",
  tags: ["Auth"],
  summary: "Request a password reset link",
  description:
    "Always answers the same way whether or not the email belongs to an account (T-032). A verified account receives a reset link (30 minutes, single use); an unverified one receives a confirmation link instead. Rate-limited.",
  request: { body: { required: true, content: { "application/json": { schema: EmailOnlyBodySchema } } } },
  responses: { 200: json(MessageSchema, "Generic acknowledgement."), 400: json(LegacyErrorSchema, "`email is required`."), 429: tooMany },
});

registry.registerPath({
  method: "post",
  path: "/api/auth/reset-password",
  tags: ["Auth"],
  summary: "Set a new password with a reset token",
  description: `Sets a new password (at least ${PASSWORD_MIN} characters, D-38) and ends every existing session of the account (T-031). Rate-limited.`,
  request: { body: { required: true, content: { "application/json": { schema: ResetPasswordBodySchema } } } },
  responses: {
    200: json(OkMessageSchema, "Password updated."),
    400: json(LegacyErrorSchema, "Missing fields, a password shorter than 10 characters, or an invalid/used/expired token."),
    429: tooMany,
    500: json(LegacyErrorSchema, "Reset failed."),
  },
});

export const MyPermissionsSchema = registry.register(
  "MyPermissions",
  z.object({
    role: RoleSchema,
    all: z.boolean().openapi({ description: "True for SUPER_ADMIN (every check passes)." }),
    permissions: z.array(z.string()).openapi({ description: "Effective permissions: role bundle, role definitions and overrides.", example: ["CRUD_OWN_LISTINGS", "PUBLISH_OWN_LISTINGS"] }),
  })
);

registry.registerPath({
  method: "get",
  path: "/api/auth/me/permissions",
  tags: ["Auth"],
  summary: "My effective permissions",
  description: "The caller's own permissions, from the database (T-031). Any signed-in user; used by the web app to show or hide screens (R-L17).",
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: json(MyPermissionsSchema, "The caller's permissions."),
    401: json(LegacyErrorSchema, "Missing, invalid, expired or revoked token."),
    403: json(LegacyErrorSchema, "The account is banned."),
  },
});
