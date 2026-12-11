// backend/src/modules/messaging/messaging.schemas.ts — messages, support, favourites and contact
// contracts (T-039d, R-H10). The controllers keep their required-field checks and messages; these
// schemas add types and upper bounds, strip unknown keys, and document every route.
import { bearerAuth, LegacyErrorSchema, registry, z } from "../../lib/openapi/registry";

const s = (max: number) => z.string().max(max);
const bearer = [{ [bearerAuth.name]: [] }];
const legacy = (d: string) => ({ description: d, content: { "application/json": { schema: LegacyErrorSchema } } });
const ok = (schema: z.ZodType, d: string) => ({ description: d, content: { "application/json": { schema } } });
const authErrors = { 401: legacy("Missing, invalid or revoked token."), 403: legacy("Not allowed (not a participant, banned, or missing role).") };
const anyJson = z.unknown();

/* ------------------------------- Messages ------------------------------- */

export const MessageContentBodySchema = registry.register("MessageContentRequest", z.object({ content: s(5000).optional().openapi({ example: "Is this still available?" }) }));
export const ListingEnquiryBodySchema = registry.register(
  "ListingEnquiryRequest",
  z.object({
    propertyId: z.string().trim().min(1).max(64),
    content: z.string().trim().min(1).max(5000).openapi({ example: "Hello, is this still available? Can I view it on Saturday?" }),
  })
);
export const StartDirectBodySchema = registry.register("StartDirectRequest", z.object({ email: s(254).optional(), subject: s(200).optional() }));
export const BroadcastBodySchema = registry.register(
  "BroadcastRequest",
  z.object({
    subject: s(200).optional(),
    content: s(10_000).optional(),
    audienceRole: z.enum(["ADMIN", "LISTER", "RENTER", "SUPER_ADMIN", "AGENT", "EDITOR"]).optional(),
    userIds: z.array(z.string().max(64)).max(5000).optional(),
  })
);
export const ThreadsQuerySchema = z.object({ type: z.string().max(20).optional().openapi({ description: "DIRECT (default), BROADCAST, SUPPORT or GROUP." }) });
export const RecipientQuerySchema = z.object({ email: s(254).optional() });

export const MESSAGE_TOO_LONG = "Messages can be up to 5,000 characters.";

const ThreadId = z.object({ id: z.string() });
export const ThreadPageQuerySchema = z.object({
  before: z.string().max(64).optional().openapi({ description: "W5 CF-5: a message id; returns the messages sent before it (older history)." }),
  limit: z.coerce.number().int().min(1).max(100).optional().openapi({ description: "Messages per page (default 50, at most 100)." }),
});
const msgDocs: [method: "get" | "post", path: string, summary: string, extra?: Record<string, unknown>][] = [
  ["get", "/api/messages/threads", "My conversations", { request: { query: ThreadsQuerySchema } }],
  ["get", "/api/messages/threads/{id}", "A conversation and its newest messages (participants only)", {
    description: "W5 CF-5: the newest `limit` messages (default 50), oldest first, plus `hasMore`; pass `before=<message id>` to load older ones. Includes the context: `property` (listing title), `stayListing`, `reservation` (booking code).",
    request: { params: ThreadId, query: ThreadPageQuerySchema },
  }],
  ["post", "/api/messages/threads/{id}/messages", "Send a message in a conversation (participants only; delivered live to participants, T-023)", {
    request: { params: ThreadId, body: { content: { "application/json": { schema: MessageContentBodySchema } } } },
  }],
  ["post", "/api/messages/threads/{id}/read", "Mark a conversation as read", { request: { params: ThreadId } }],
  ["get", "/api/messages/unread-count", "My unread message count", { request: { query: ThreadsQuerySchema } }],
  ["post", "/api/messages/threads", "Send an enquiry from a listing page (R-M25)", {
    description: "Creates or reuses the conversation between the caller and the listing's lister, linked to the listing, and posts the message (delivered live). The listing must be published; listers cannot enquire about their own listing. Signed-in, not banned users.",
    request: { body: { content: { "application/json": { schema: ListingEnquiryBodySchema } } } },
  }],
  ["post", "/api/messages/start-direct", "Start (or reopen) a direct conversation with a user by email", {
    description: "W5 CF-5 messaging matrix: CribSpot staff (ADMIN, SUPER_ADMIN) may message anyone and anyone may message staff; otherwise only a conversation the two already share about a listing or a booking is reopened. Anything else → 403 `MESSAGING_NOT_ALLOWED`.",
    request: { body: { content: { "application/json": { schema: StartDirectBodySchema } } } },
  }],
  ["get", "/api/messages/validate-recipient", "Can I message this email? Answers `{ ok }` only, never the recipient's identity (T-032)", { request: { query: RecipientQuerySchema } }],
  ["get", "/api/messages/validate-recipient-email", "Same check, legacy name (`{ ok }`)", { request: { query: RecipientQuerySchema } }],
  ["post", "/api/messages/broadcast", "Send an announcement to a role or chosen users (ADMIN, SUPER_ADMIN)", {
    request: { body: { content: { "application/json": { schema: BroadcastBodySchema } } } },
  }],
];
for (const [method, path, summary, extra] of msgDocs) {
  registry.registerPath({
    method,
    path,
    tags: ["Messages"],
    summary,
    security: bearer,
    ...(extra ?? {}),
    responses: { 200: ok(anyJson, "Success."), 400: legacy("Invalid input."), ...authErrors, 404: legacy("Not found.") },
  } as Parameters<typeof registry.registerPath>[0]);
}

/* -------------------------------- Support -------------------------------- */

export const CreateTicketBodySchema = registry.register(
  "CreateSupportTicketRequest",
  z.object({ subject: s(200).optional(), category: s(60).optional(), message: s(10_000).optional() })
);
export const TicketReplyBodySchema = registry.register("SupportReplyRequest", z.object({ content: s(10_000).optional() }));
export const TicketStatusBodySchema = registry.register("SupportStatusRequest", z.object({ status: s(20).optional().openapi({ description: "OPEN or CLOSED." }) }));
export const TicketListQuerySchema = z.object({ status: s(20).optional(), q: s(200).optional() });
const fileField = z.string().openapi({ format: "binary" });

registry.registerPath({
  method: "post",
  path: "/api/support/tickets",
  tags: ["Support"],
  summary: "Open a support ticket",
  description: "multipart/form-data: `subject`, `category`, `message`, and up to 3 attachments (`file`, `files`) — images or PDF by content (T-022).",
  security: bearer,
  request: { body: { content: { "multipart/form-data": { schema: CreateTicketBodySchema.extend({ file: fileField.optional(), files: z.array(fileField).optional() }) } } } },
  responses: { 201: ok(anyJson, "Ticket created."), 400: legacy("Missing or too long fields."), ...authErrors, 415: legacy("Attachment type not accepted.") },
});
registry.registerPath({
  method: "get",
  path: "/api/support/tickets",
  tags: ["Support"],
  summary: "My tickets (all tickets for admins)",
  security: bearer,
  request: { query: TicketListQuerySchema },
  responses: { 200: ok(anyJson, "Tickets."), ...authErrors },
});
registry.registerPath({
  method: "get",
  path: "/api/support/tickets/{id}",
  tags: ["Support"],
  summary: "A ticket with its messages (creator or admin)",
  security: bearer,
  request: { params: ThreadId },
  responses: { 200: ok(anyJson, "Ticket."), ...authErrors, 404: legacy("Not found.") },
});
registry.registerPath({
  method: "post",
  path: "/api/support/tickets/{id}/messages",
  tags: ["Support"],
  summary: "Reply to a ticket (creator or admin)",
  description: "multipart/form-data: `content` plus optional attachments (images or PDF).",
  security: bearer,
  request: { params: ThreadId, body: { content: { "multipart/form-data": { schema: TicketReplyBodySchema.extend({ file: fileField.optional() }) } } } },
  responses: { 201: ok(anyJson, "Reply added."), 400: legacy("Empty or too long reply."), ...authErrors, 404: legacy("Not found."), 415: legacy("Attachment type not accepted.") },
});
registry.registerPath({
  method: "patch",
  path: "/api/support/tickets/{id}/status",
  tags: ["Support"],
  summary: "Open or close a ticket",
  security: bearer,
  request: { params: ThreadId, body: { content: { "application/json": { schema: TicketStatusBodySchema } } } },
  responses: { 200: ok(anyJson, "Updated."), ...authErrors, 404: legacy("Not found.") },
});

/* ------------------------------- Favourites ------------------------------- */

const FavParam = z.object({ propertyId: z.string() });
for (const [method, path, summary] of [
  ["post", "/api/favorites/{propertyId}", "Save a listing"],
  ["delete", "/api/favorites/{propertyId}", "Remove a saved listing"],
  ["post", "/api/favorites/{propertyId}/toggle", "Save or unsave a listing"],
] as const) {
  registry.registerPath({ method, path, tags: ["Favourites"], summary, security: bearer, request: { params: FavParam }, responses: { 200: ok(anyJson, "Done."), ...authErrors, 404: legacy("Listing not found.") } });
}
registry.registerPath({ method: "get", path: "/api/favorites/me", tags: ["Favourites"], summary: "My saved listings", security: bearer, responses: { 200: ok(anyJson, "Saved listings."), ...authErrors } });

/* -------------------------------- Contact -------------------------------- */

export const ContactBodySchema = registry.register(
  "ContactRequest",
  z.object({ name: s(120).optional(), email: s(254).optional(), category: s(40).optional(), subject: s(200).optional(), message: s(10_000).optional() })
);
export const ContactEmailBodySchema = registry.register("ContactEmailCheckRequest", z.object({ email: s(254).optional() }));

registry.registerPath({
  method: "post",
  path: "/api/contact",
  tags: ["Contact"],
  summary: "Send the contact form",
  description: "Public. Name, email (deliverability checked), category, subject and a message of at least 10 characters. Rate-limited.",
  request: { body: { content: { "application/json": { schema: ContactBodySchema } } } },
  responses: { 200: ok(anyJson, "Sent."), 400: legacy("Missing, invalid or too long fields."), 429: legacy("Too many messages.") },
});
registry.registerPath({
  method: "post",
  path: "/api/contact/validate-email",
  tags: ["Contact"],
  summary: "Check that an email address can receive mail",
  request: { body: { content: { "application/json": { schema: ContactEmailBodySchema } } } },
  responses: { 200: ok(z.looseObject({ valid: z.boolean() }), "Deliverable."), 400: ok(z.looseObject({ valid: z.boolean() }), "Not deliverable."), 429: legacy("Too many checks.") },
});
