// backend/src/modules/stays/paymentMethods.ts — host payment methods and their gated reveal (A-49 §17.3).
// Values are never logged and never appear in public, search or listing DTOs. Bank account numbers
// are encrypted at rest (secretBox); reservation snapshots keep them encrypted too.
import { HostPaymentMethodType, Prisma, ReservationStatus } from "@prisma/client";
import prisma from "../../utils/prisma";
import { DomainError } from "../../lib/http/errors";
import { bearerAuth, ErrorEnvelopeSchema, registry, z } from "../../lib/openapi/registry";
import { resolveEffectivePermissions } from "../../utils/rbac";
import { open, seal } from "./secretBox";
import { KENYAN_PHONE_HINT, normaliseKenyanMsisdn } from "../../lib/phone";

type Tx = Prisma.TransactionClient;

/* --------------------------------- schemas --------------------------------- */

const t = (max: number) => z.string().trim().max(max);
const digits = (min: number, max: number, what: string) => z.string().trim().regex(new RegExp(`^\\d{${min},${max}}$`), `${what} must be ${min}–${max} digits.`);
// W6c: the shared Kenyan mobile standard (src/lib/phone.ts).
const phone = z
  .string()
  .trim()
  .max(30)
  .refine((v) => normaliseKenyanMsisdn(v) !== null, KENYAN_PHONE_HINT)
  .transform((v) => normaliseKenyanMsisdn(v)!);
const common = { label: t(60).optional(), instructions: t(1000).optional(), isActive: z.boolean().optional() };

export const PaymentMethodInputSchema = registry.register(
  "HostPaymentMethodInput",
  z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("MPESA_PAYBILL"), businessNumber: digits(5, 7, "The business number"), accountReference: t(40).min(1), ...common }),
    z.strictObject({ type: z.literal("MPESA_TILL"), tillNumber: digits(5, 8, "The till number"), ...common }),
    z.strictObject({ type: z.literal("MPESA_SEND_MONEY"), phoneNumber: phone, accountName: t(80).min(1), ...common }),
    z.strictObject({
      type: z.literal("BANK_TRANSFER"),
      bankName: t(80).min(1),
      bankBranch: t(80).optional(),
      accountName: t(80).min(1),
      bankAccountNumber: z.string().trim().regex(/^[0-9A-Za-z-]{6,30}$/, "Enter the account number (6–30 letters or digits)."),
      ...common,
    }),
  ])
);
export type PaymentMethodInput = z.infer<typeof PaymentMethodInputSchema>;

export const PaymentMethodSchema = registry.register(
  "HostPaymentMethod",
  z.object({
    id: z.string(),
    type: z.enum(["MPESA_PAYBILL", "MPESA_TILL", "MPESA_SEND_MONEY", "BANK_TRANSFER"]),
    label: z.string().nullable(),
    businessNumber: z.string().nullable(),
    accountReference: z.string().nullable(),
    tillNumber: z.string().nullable(),
    phoneNumber: z.string().nullable(),
    accountName: z.string().nullable(),
    bankName: z.string().nullable(),
    bankBranch: z.string().nullable(),
    bankAccountNumber: z.string().nullable().openapi({ description: "Decrypted only for the host, the booking's guest (when allowed) and admins." }),
    instructions: z.string().nullable(),
    isActive: z.boolean(),
  })
);

/* -------------------------------- mapping -------------------------------- */

type Row = { id: string; type: HostPaymentMethodType; label: string | null; businessNumber: string | null; accountReference: string | null; tillNumber: string | null; phoneNumber: string | null; accountName: string | null; bankName: string | null; bankBranch: string | null; bankAccountNumberEnc: string | null; bankAccountLast4?: string | null; instructions: string | null; isActive: boolean };

function toData(input: PaymentMethodInput) {
  const base = { type: input.type, label: input.label ?? null, instructions: input.instructions ?? null, isActive: input.isActive ?? true, businessNumber: null, accountReference: null, tillNumber: null, phoneNumber: null, accountName: null, bankName: null, bankBranch: null, bankAccountNumberEnc: null, bankAccountLast4: null } as Record<string, unknown>;
  switch (input.type) {
    case "MPESA_PAYBILL":
      return { ...base, businessNumber: input.businessNumber, accountReference: input.accountReference };
    case "MPESA_TILL":
      return { ...base, tillNumber: input.tillNumber };
    case "MPESA_SEND_MONEY":
      return { ...base, phoneNumber: input.phoneNumber, accountName: input.accountName };
    case "BANK_TRANSFER":
      return { ...base, bankName: input.bankName, bankBranch: input.bankBranch ?? null, accountName: input.accountName, bankAccountNumberEnc: seal(input.bankAccountNumber), bankAccountLast4: input.bankAccountNumber.slice(-4) };
  }
}

/** The full (decrypted) view, for the host, the entitled guest and admins only. */
export function revealView(r: Row) {
  return {
    id: r.id,
    type: r.type,
    label: r.label,
    businessNumber: r.businessNumber,
    accountReference: r.accountReference,
    tillNumber: r.tillNumber,
    phoneNumber: r.phoneNumber,
    accountName: r.accountName,
    bankName: r.bankName,
    bankBranch: r.bankBranch,
    bankAccountNumber: r.bankAccountNumberEnc ? open(r.bankAccountNumberEnc) : null,
    instructions: r.instructions,
    isActive: r.isActive,
  };
}

/* --------------------------------- host CRUD --------------------------------- */

const select = { id: true, type: true, label: true, businessNumber: true, accountReference: true, tillNumber: true, phoneNumber: true, accountName: true, bankName: true, bankBranch: true, bankAccountNumberEnc: true, bankAccountLast4: true, instructions: true, isActive: true } as const;

export async function listMethods(hostId: string) {
  const rows = await prisma.hostPaymentMethod.findMany({ where: { hostId }, select, orderBy: { createdAt: "asc" } });
  return rows.map(revealView);
}

export async function createMethod(hostId: string, input: PaymentMethodInput) {
  const count = await prisma.hostPaymentMethod.count({ where: { hostId } });
  if (count >= 10) throw new DomainError("TOO_MANY_METHODS", 400, "You can keep at most 10 payment methods.");
  const row = await prisma.hostPaymentMethod.create({ data: { ...(toData(input) as Prisma.HostPaymentMethodUncheckedCreateInput), hostId }, select });
  return revealView(row);
}

async function own(hostId: string, id: string) {
  const row = await prisma.hostPaymentMethod.findUnique({ where: { id }, select: { ...select, hostId: true } });
  if (!row || row.hostId !== hostId) throw new DomainError("NOT_FOUND", 404, "Payment method not found.");
  return row;
}

/** Replaces the method (type included). Reservations keep the snapshot taken at acceptance. */
export async function updateMethod(hostId: string, id: string, input: PaymentMethodInput) {
  await own(hostId, id);
  return revealView(await prisma.hostPaymentMethod.update({ where: { id }, data: toData(input) as Prisma.HostPaymentMethodUncheckedUpdateInput, select }));
}

export async function deleteMethod(hostId: string, id: string) {
  await own(hostId, id);
  await prisma.hostPaymentMethod.delete({ where: { id } });
  return { ok: true as const };
}

/** Snapshot of the host's active methods for a reservation (bank numbers stay encrypted). */
export async function snapshotMethods(tx: Tx, hostId: string): Promise<Row[]> {
  return tx.hostPaymentMethod.findMany({ where: { hostId, isActive: true }, select, orderBy: { createdAt: "asc" } });
}

/* ----------------------------------- reveal ----------------------------------- */

/** Admins with VIEW_ALL_RESERVATIONS (SUPER_ADMIN always), from the database (T-031). */
export async function canViewAllReservations(userId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!u) return false;
  if (u.role === "SUPER_ADMIN") return true;
  return (await resolveEffectivePermissions(userId)).permissions.includes("VIEW_ALL_RESERVATIONS");
}

/** Statuses in which the booking's guest may see the snapshot (§17.3: from AWAITING_PAYMENT, or from CONFIRMED for pay on arrival/checkout). */
const GUEST_CAN_SEE: ReservationStatus[] = [
  ReservationStatus.AWAITING_PAYMENT,
  ReservationStatus.PAYMENT_SUBMITTED,
  ReservationStatus.CONFIRMED,
  ReservationStatus.COMPLETED,
  ReservationStatus.NO_SHOW,
  ReservationStatus.DISPUTED,
];

/**
 * The payment instructions of one reservation. Guest of that booking (allowed statuses), its host,
 * or an admin with VIEW_ALL_RESERVATIONS; anyone else gets 404 (no existence leak). Every reveal is
 * recorded as a ReservationEvent without the values.
 */
export async function revealInstructions(userId: string, reservationId: string) {
  const r = await prisma.reservation.findUnique({ where: { id: reservationId }, select: { id: true, guestId: true, hostId: true, status: true, paymentMode: true, paymentInstructions: true, collectedViaCribSpot: true } });
  if (!r) throw new DomainError("NOT_FOUND", 404, "Reservation not found.");
  // W6 (A-55): pay now goes to CribSpot by M-PESA prompt; no host payment details are involved.
  if (r.collectedViaCribSpot && (r.guestId === userId || r.hostId === userId)) throw new DomainError("PAID_THROUGH_CRIBSPOT", 409, "This booking is paid to CribSpot with an M-PESA prompt from the trip page.");
  let actor: "GUEST" | "HOST" | "ADMIN" | null = null;
  if (r.hostId === userId) actor = "HOST";
  else if (r.guestId === userId) actor = GUEST_CAN_SEE.includes(r.status) ? "GUEST" : null;
  else {
    if (await canViewAllReservations(userId)) actor = "ADMIN";
  }
  if (!actor) {
    if (r.guestId === userId) throw new DomainError("NOT_YET_AVAILABLE", 409, "Payment details appear once the host accepts your request.");
    throw new DomainError("NOT_FOUND", 404, "Reservation not found.");
  }
  const methods = Array.isArray(r.paymentInstructions) ? (r.paymentInstructions as unknown as Row[]) : [];
  await prisma.reservationEvent.create({ data: { reservationId: r.id, type: "PAYMENT_INSTRUCTIONS_VIEWED", actorId: userId, actorType: actor, metadata: { methods: methods.length } } });
  return {
    reservationId: r.id,
    paymentMode: r.paymentMode,
    methods: methods.map(revealView),
    warning: "Pay only to the details shown here. CribSpot never asks you to pay anyone else, and never handles the payment.",
  };
}

/* ---------------------------------- OpenAPI ---------------------------------- */

const errBody = (d: string) => ({ description: d, content: { "application/json": { schema: ErrorEnvelopeSchema } } });
const okJson = (schema: z.ZodType, d: string) => ({ description: d, content: { "application/json": { schema } } });
const bearer = [{ [bearerAuth.name]: [] }];
const hostErrors = { 401: errBody("Not signed in."), 403: errBody("Banned, or lacks `MANAGE_OWN_STAYS`."), 404: errBody("Not found, not yours, or BnB is off.") };
const path = (method: "get" | "post" | "put" | "delete", p: string, summary: string, description: string, extra: object) =>
  registry.registerPath({ method, path: p, tags: ["BnB: host payment methods"], summary, description, security: bearer, ...extra } as never);

path("get", "/api/host/payment-methods", "My payment methods", "The host's own methods, decrypted for them.", { responses: { 200: okJson(z.array(PaymentMethodSchema), "Methods."), ...hostErrors } });
path("post", "/api/host/payment-methods", "Add a payment method", "M-PESA Paybill, Till, Send Money or bank transfer (account number encrypted at rest). At most 10. 503 `ENCRYPTION_UNAVAILABLE` if bank encryption is not configured.", {
  request: { body: { required: true, content: { "application/json": { schema: PaymentMethodInputSchema } } } },
  responses: { 201: okJson(PaymentMethodSchema, "Added."), 400: errBody("Invalid details."), 503: errBody("Bank encryption not configured."), ...hostErrors },
});
path("put", "/api/host/payment-methods/{id}", "Replace a payment method", "Reservations already accepted keep the snapshot taken at acceptance.", {
  request: { params: z.object({ id: z.string() }), body: { required: true, content: { "application/json": { schema: PaymentMethodInputSchema } } } },
  responses: { 200: okJson(PaymentMethodSchema, "Replaced."), 400: errBody("Invalid details."), ...hostErrors },
});
path("delete", "/api/host/payment-methods/{id}", "Delete a payment method", "", { request: { params: z.object({ id: z.string() }) }, responses: { 200: okJson(z.object({ ok: z.literal(true) }), "Deleted."), ...hostErrors } });

registry.registerPath({
  method: "get",
  path: "/api/reservations/{id}/payment-instructions",
  tags: ["BnB: reservations"],
  summary: "Payment instructions of a reservation (gated)",
  description:
    "The host's payment methods as snapshotted at acceptance. Visible to the booking's guest from AWAITING_PAYMENT (pay now) or from CONFIRMED (pay on arrival / at checkout), to its host, and to admins with `VIEW_ALL_RESERVATIONS`. Everyone else gets 404. Each reveal is recorded (without the values).",
  security: bearer,
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: okJson(z.object({ reservationId: z.string(), paymentMode: z.enum(["PAY_NOW", "PAY_ON_ARRIVAL", "PAY_AT_CHECKOUT"]).nullable(), methods: z.array(PaymentMethodSchema), warning: z.string() }), "Instructions."),
    401: errBody("Not signed in."),
    404: errBody("Not found or not yours."),
    409: errBody("The guest's request has not been accepted yet (`NOT_YET_AVAILABLE`)."),
  },
});
