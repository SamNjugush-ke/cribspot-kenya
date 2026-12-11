// backend/src/modules/finance/finance.routes.ts — W6 (A-55): the admin Finance area, mounted at /api/admin/finance.
// Each route needs its own permission (super admin by default, assignable in Access control): PROCESS_REFUNDS,
// PROCESS_PAYOUTS, VIEW_LEDGER. Every money action is audited with the actor, IP and reason.
import { Router } from "express";
import prisma from "../../utils/prisma";
import { DomainError } from "../../lib/http/errors";
import { registry, z } from "../../lib/openapi/registry";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";
import { requirePermission } from "../../middlewares/requirePermission";
import { markRefundPaid } from "./payNowMoney.service";
import { decideNameCheck, markWithdrawalPaid, payoutMethodView, rejectWithdrawal, withdrawalReview, withdrawalView } from "./wallet.service";
import { getRules } from "../settings/platformRules";
import { accountEntries, chartOfAccounts, collections, exportCsv, financeSummary, reconciliation, subAccounts } from "./finance.queries";
import { CHART, type AccountCode } from "../ledger/ledger.service";

export const financeRoutes = Router();
financeRoutes.use(verifyToken, requireAuth);

const h =
  (fn: (req: import("express").Request, res: import("express").Response) => Promise<unknown>) =>
  (req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) =>
    fn(req, res).catch(next);
export function parse<T extends z.ZodType>(schema: T, v: unknown): z.infer<T> {
  const r = schema.safeParse(v);
  if (!r.success) throw new DomainError("VALIDATION_ERROR", 400, r.error.issues[0]?.message ?? "The request is invalid.", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  return r.data;
}

/* ---------------------------------- refund queue ---------------------------------- */

export const MarkPaidBodySchema = registry.register(
  "MarkPayoutPaidRequest",
  z.strictObject({
    reference: z.string().trim().min(6).max(40).regex(/^[A-Za-z0-9-]+$/, "The reference has letters, digits or dashes only.").openapi({ example: "SKL4ABCD12" }),
    amountSentKes: z.number().int().min(1).max(100_000_000),
    sentAt: z.iso.datetime({ offset: true }).or(z.iso.date()).openapi({ description: "When the money was sent." }),
    chargesKes: z.number().int().min(0).max(100_000).optional().openapi({ description: "M-PESA or bank charges paid on the transfer." }),
    confirm: z.literal(true).openapi({ description: "The review tick: \"I have sent KES X to … and the reference is correct\"." }),
  })
);
const RefundQuery = z.strictObject({ status: z.enum(["DUE", "PAID"]).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() });

async function refundRow(id: string) {
  const it = await prisma.refundPayout.findUnique({ where: { id } });
  if (!it) throw new DomainError("NOT_FOUND", 404, "Refund not found.");
  const [guest, res] = await Promise.all([
    it.guestId ? prisma.user.findUnique({ where: { id: it.guestId }, select: { id: true, name: true, email: true, phone: true } }) : null,
    it.reservationId ? prisma.reservation.findUnique({ where: { id: it.reservationId }, select: { id: true, code: true, status: true, totalKes: true, checkIn: true, listing: { select: { title: true } } } }) : null,
  ]);
  return { ...it, guest, reservation: res };
}

financeRoutes.get("/refunds", requirePermission("PROCESS_REFUNDS"), h(async (req, res) => {
  const q = parse(RefundQuery, req.query);
  const where = q.status ? { status: q.status } : {};
  const page = q.page ?? 1;
  const [rows, total] = await Promise.all([prisma.refundPayout.findMany({ where, orderBy: { createdAt: q.status === "PAID" ? "desc" : "asc" }, take: 50, skip: (page - 1) * 50 }), prisma.refundPayout.count({ where })]);
  res.set("X-Total-Count", String(total));
  res.json(await Promise.all(rows.map((r) => refundRow(r.id))));
}));
financeRoutes.get("/refunds/:id", requirePermission("PROCESS_REFUNDS"), h(async (req, res) => {
  const row = await refundRow(req.params.id);
  const rules = await getRules();
  res.json({ ...row, cribspotBearsMpesaCharges: rules.payments.cribspotBearsMpesaCharges });
}));
financeRoutes.post("/refunds/:id/mark-paid", requirePermission("PROCESS_REFUNDS"), h(async (req, res) => {
  res.json(await markRefundPaid(req, req.params.id, parse(MarkPaidBodySchema, req.body)));
}));

/* ---------------------------------- withdrawals ---------------------------------- */

const WithdrawalQuery = z.strictObject({ status: z.enum(["REQUESTED", "APPROVED", "PROCESSING", "PAID", "FAILED", "REJECTED", "CANCELLED"]).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() });
const RejectBody = registry.register("RejectWithdrawalRequest", z.strictObject({ reason: z.string().trim().min(3).max(1000) }));
const NameCheckBody = registry.register("NameCheckDecisionRequest", z.strictObject({ reason: z.string().trim().min(3).max(1000).optional() }));

financeRoutes.get("/withdrawals", requirePermission("PROCESS_PAYOUTS"), h(async (req, res) => {
  const q = parse(WithdrawalQuery, req.query);
  const where = q.status ? { status: q.status } : {};
  const page = q.page ?? 1;
  const [rows, total] = await Promise.all([prisma.withdrawal.findMany({ where, orderBy: { createdAt: "asc" }, take: 50, skip: (page - 1) * 50 }), prisma.withdrawal.count({ where })]);
  const hosts = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.hostId))] } }, select: { id: true, name: true, email: true } });
  res.set("X-Total-Count", String(total));
  res.json(rows.map((r) => ({ ...withdrawalView(r), host: hosts.find((x) => x.id === r.hostId) ?? null })));
}));
financeRoutes.get("/withdrawals/:id", requirePermission("PROCESS_PAYOUTS"), h(async (req, res) => res.json(await withdrawalReview(req, req.params.id))));
financeRoutes.post("/withdrawals/:id/mark-paid", requirePermission("PROCESS_PAYOUTS"), h(async (req, res) => res.json(await markWithdrawalPaid(req, req.params.id, parse(MarkPaidBodySchema, req.body)))));
financeRoutes.post("/withdrawals/:id/reject", requirePermission("PROCESS_PAYOUTS"), h(async (req, res) => res.json(await rejectWithdrawal(req, req.params.id, parse(RejectBody, req.body).reason))));

financeRoutes.get("/payout-name-checks", requirePermission("PROCESS_PAYOUTS"), h(async (_req, res) => {
  const rows = await prisma.hostPayoutMethod.findMany({ where: { nameCheck: "PENDING", active: true }, orderBy: { createdAt: "asc" }, take: 100 });
  const hosts = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.hostId) } }, select: { id: true, name: true, email: true, phone: true } });
  res.json(rows.map((m) => ({ ...payoutMethodView(m), host: hosts.find((x) => x.id === m.hostId) ?? null })));
}));
financeRoutes.post("/payout-name-checks/:id/approve", requirePermission("PROCESS_PAYOUTS"), h(async (req, res) => res.json(await decideNameCheck(req, req.params.id, true))));
financeRoutes.post("/payout-name-checks/:id/reject", requirePermission("PROCESS_PAYOUTS"), h(async (req, res) => res.json(await decideNameCheck(req, req.params.id, false, parse(NameCheckBody, req.body).reason))));

/* ------------------------------ ledger and reports (VIEW_LEDGER) ------------------------------ */

const CodeEnum = z.enum(Object.keys(CHART) as [AccountCode, ...AccountCode[]]);
const EntriesQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(10_000).optional() });
const CollectionsQuery = z.strictObject({ status: z.enum(["PENDING", "SUCCESS", "FAILED", "EXPIRED"]).optional(), disposition: z.enum(["BOOKING", "SUSPENSE"]).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() });
const ReconQuery = z.strictObject({ date: z.iso.date().openapi({ description: "Nairobi calendar day, YYYY-MM-DD." }) });
const ExportKind = z.enum(["summary", "ledger", "collections", "refunds", "withdrawals"]);
const VIEW = requirePermission("VIEW_LEDGER");

financeRoutes.get("/summary", VIEW, h(async (_req, res) => res.json(await financeSummary())));
financeRoutes.get("/ledger/accounts", VIEW, h(async (_req, res) => res.json(await chartOfAccounts())));
financeRoutes.get("/ledger/accounts/:code/sub-accounts", VIEW, h(async (req, res) => res.json(await subAccounts(parse(CodeEnum, req.params.code)))));
financeRoutes.get("/ledger/entries/:key", VIEW, h(async (req, res) => {
  const key = parse(z.string().regex(/^\d{4}(:[A-Za-z0-9_-]{1,64})?$/, "Unknown account."), req.params.key);
  res.json(await accountEntries(key, parse(EntriesQuery, req.query).page ?? 1));
}));
financeRoutes.get("/collections", VIEW, h(async (req, res) => {
  const q = parse(CollectionsQuery, req.query);
  const out = await collections(q.status, q.disposition, q.page ?? 1);
  res.set("X-Total-Count", String(out.total));
  res.json(out.rows);
}));
financeRoutes.get("/reconciliation", VIEW, h(async (req, res) => res.json(await reconciliation(parse(ReconQuery, req.query).date))));
financeRoutes.get("/export/:kind.csv", VIEW, h(async (req, res) => {
  const kind = parse(ExportKind, req.params.kind);
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", `attachment; filename="cribspot-${kind}.csv"`);
  res.send(await exportCsv(kind));
}));

/* ------------------------------------- docs ------------------------------------- */

const errJson = (d: string) => ({ description: d, content: { "application/json": { schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) } } });
const sec = [{ bearerAuth: [] }];
const RefundItemSchema = registry.register(
  "RefundQueueItem",
  z.object({
    id: z.string(),
    reservationId: z.string().nullable(),
    stayPaymentId: z.string().nullable(),
    guestId: z.string().nullable(),
    phone: z.string().nullable(),
    amountKes: z.number().int(),
    source: z.enum(["CANCELLATION", "SUSPENSE", "DISPUTE"]),
    status: z.enum(["DUE", "PAID"]),
    reason: z.string(),
    reference: z.string().nullable(),
    amountSentKes: z.number().int().nullable(),
    chargesKes: z.number().int().nullable(),
    sentAt: z.string().nullable(),
    paidAt: z.string().nullable(),
    createdAt: z.string(),
    guest: z.object({ id: z.string(), name: z.string(), email: z.string(), phone: z.string().nullable() }).nullable(),
    reservation: z.looseObject({}).nullable(),
  })
);
export const financeDoc = (method: "get" | "post", path: string, summary: string, description: string, extra: object) =>
  registry.registerPath({ method, path, tags: ["Finance"], summary, description, security: sec, ...extra } as never);
const P = z.object({ id: z.string() });
const common = { 401: errJson("Not signed in."), 403: errJson("Lacks the permission.") };
financeDoc("get", "/api/admin/finance/refunds", "Refund queue", "`PROCESS_REFUNDS`. Every refund due to a guest: cancellations and dispute decisions (2300 refund payable) and suspense (2400: late, duplicate, wrong-amount payments). `X-Total-Count`.", {
  request: { query: RefundQuery },
  responses: { 200: { description: "Items.", content: { "application/json": { schema: z.array(RefundItemSchema) } } }, 400: errJson("Invalid filter."), ...common },
});
financeDoc("get", "/api/admin/finance/refunds/{id}", "One refund, for the review step", "`PROCESS_REFUNDS`. Guest name and phone, amount, booking, source and whether CribSpot bears the M-PESA charges.", {
  request: { params: P },
  responses: { 200: { description: "Item.", content: { "application/json": { schema: RefundItemSchema.extend({ cribspotBearsMpesaCharges: z.boolean() }) } } }, 404: errJson("Not found."), ...common },
});
financeDoc("post", "/api/admin/finance/refunds/{id}/mark-paid", "Mark refunded (after sending the money by hand)", "`PROCESS_REFUNDS`. Requires the review tick; the amount sent must equal the amount due (less charges when CribSpot does not bear them; 400 `AMOUNT_MISMATCH`); the reference is unique (409 `DUPLICATE_REFERENCE`); nobody can refund their own account (403 `SELF_PROCESSING`). Posts 2300/2400 → 1100 (charges 5000/1200). A linked booking then asks the guest to confirm receipt (auto after `bnb.timing.refundAutoConfirmDays`) → REFUNDED.", {
  request: { params: P, body: { required: true, content: { "application/json": { schema: MarkPaidBodySchema } } } },
  responses: { 200: { description: "Marked paid.", content: { "application/json": { schema: RefundItemSchema.omit({ guest: true, reservation: true }) } } }, 400: errJson("Invalid input or amount mismatch."), 404: errJson("Not found."), 409: errJson("Already paid or duplicate reference."), ...common },
});

const AdminWithdrawal = z.looseObject({ id: z.string(), amountKes: z.number().int(), status: z.string(), host: z.looseObject({}).nullable() });
financeDoc("get", "/api/admin/finance/withdrawals", "Withdrawals queue", "`PROCESS_PAYOUTS`. Oldest first; filter by status. `X-Total-Count`.", { request: { query: WithdrawalQuery }, responses: { 200: { description: "Withdrawals.", content: { "application/json": { schema: z.array(AdminWithdrawal) } } }, 400: errJson("Invalid filter."), ...common } });
financeDoc("get", "/api/admin/finance/withdrawals/{id}", "Review before paying (OD-7)", "`PROCESS_PAYOUTS`. Host, payout method with full details (decrypted for this view only; audited `PAYOUT_DETAILS_VIEWED`), when the method last changed, the host's balances and the bookings the money came from.", { request: { params: P }, responses: { 200: { description: "Review.", content: { "application/json": { schema: z.looseObject({}) } } }, 404: errJson("Not found."), ...common } });
financeDoc("post", "/api/admin/finance/withdrawals/{id}/mark-paid", "Mark paid (one admin, after the review)", "`PROCESS_PAYOUTS`; no second approval (OD-7). The review tick is required; amount sent = amount requested (less charges when CribSpot does not bear them; 400 `AMOUNT_MISMATCH`); unique reference (409 `DUPLICATE_REFERENCE`); never to the admin's own account (403 `SELF_PROCESSING`). Posts 2200 → 1100 (charges 5000/1200). Emails and notifies the host.", {
  request: { params: P, body: { required: true, content: { "application/json": { schema: MarkPaidBodySchema } } } },
  responses: { 200: { description: "Paid.", content: { "application/json": { schema: z.looseObject({}) } } }, 400: errJson("Invalid input."), 404: errJson("Not found."), 409: errJson("Not open, or duplicate reference."), ...common },
});
financeDoc("post", "/api/admin/finance/withdrawals/{id}/reject", "Reject a withdrawal", "`PROCESS_PAYOUTS`. A reason is required; the amount returns to the host's available balance (2200 → 2100).", {
  request: { params: P, body: { required: true, content: { "application/json": { schema: RejectBody } } } },
  responses: { 200: { description: "Rejected.", content: { "application/json": { schema: z.looseObject({}) } } }, 409: errJson("Not open."), ...common },
});
financeDoc("get", "/api/admin/finance/payout-name-checks", "First payout methods waiting for a name check", "`PROCESS_PAYOUTS`. Confirm the account name matches the host.", { responses: { 200: { description: "Methods.", content: { "application/json": { schema: z.array(z.looseObject({})) } } }, ...common } });
financeDoc("post", "/api/admin/finance/payout-name-checks/{id}/approve", "Approve a name check", "`PROCESS_PAYOUTS`. Audited; the host is told.", { request: { params: P }, responses: { 200: { description: "Approved.", content: { "application/json": { schema: z.looseObject({}) } } }, 409: errJson("Already decided."), ...common } });
financeDoc("post", "/api/admin/finance/payout-name-checks/{id}/reject", "Reject a name check", "`PROCESS_PAYOUTS`. Optional reason; audited; the host is told.", { request: { params: P, body: { required: false, content: { "application/json": { schema: NameCheckBody } } } }, responses: { 200: { description: "Rejected.", content: { "application/json": { schema: z.looseObject({}) } } }, 409: errJson("Already decided."), ...common } });

const loose = (d: string) => ({ description: d, content: { "application/json": { schema: z.looseObject({}) } } });
const looseArr = (d: string) => ({ description: d, content: { "application/json": { schema: z.array(z.looseObject({})) } } });
financeDoc("get", "/api/admin/finance/summary", "CribSpot revenue apart from guest funds held (OD-6)", "`VIEW_LEDGER`. Revenue (packages, processing fees), M-PESA charges, guest funds held by account (1100, 2000–2500), cash (1100 guest funds, 1200 operating), host debt (1300) and whether 1100 equals the liabilities.", { responses: { 200: loose("Summary."), ...common } });
financeDoc("get", "/api/admin/finance/ledger/accounts", "Chart of accounts with balances", "`VIEW_LEDGER`. One row per code (sum over its per-host or per-booking sub-accounts).", { responses: { 200: looseArr("Accounts."), ...common } });
financeDoc("get", "/api/admin/finance/ledger/accounts/{code}/sub-accounts", "Sub-accounts of a code", "`VIEW_LEDGER`. Per host or per booking, largest balance first.", { request: { params: z.object({ code: CodeEnum }) }, responses: { 200: looseArr("Sub-accounts."), 400: errJson("Unknown code."), ...common } });
financeDoc("get", "/api/admin/finance/ledger/entries/{key}", "Entries of an account", "`VIEW_LEDGER`. `key` is a code (all its sub-accounts) or a sub-account key (`2000:<hostId>`). Newest first, 100 per page.", { request: { params: z.object({ key: z.string() }), query: EntriesQuery }, responses: { 200: loose("Entries and total."), 400: errJson("Unknown account."), ...common } });
financeDoc("get", "/api/admin/finance/collections", "Collections (pay-now M-PESA payments)", "`VIEW_LEDGER`. Every stay payment attempt, with where a verified payment went (booking or suspense) and, for support, what M-PESA answered (`mpesa`: the STK push response, any provisional failure inside the prompt window, and the final result code, text and source). `X-Total-Count`.", { request: { query: CollectionsQuery }, responses: { 200: looseArr("Payments."), 400: errJson("Invalid filter."), ...common } });
financeDoc("get", "/api/admin/finance/reconciliation", "Daily reconciliation", "`VIEW_LEDGER`. For a Nairobi day: opening guest funds held, collected − refunded − paid out − fee revenue (± other transfers) = closing held; operating cash and the till total (1100 + 1200) to compare with the M-PESA statement; the ledger invariant check.", { request: { query: ReconQuery }, responses: { 200: loose("Reconciliation."), 400: errJson("Invalid date."), ...common } });
financeDoc("get", "/api/admin/finance/export/{kind}.csv", "Finance CSV exports", "`VIEW_LEDGER`. summary (revenue apart from guest funds), ledger, collections, refunds or withdrawals.", { request: { params: z.object({ kind: ExportKind }) }, responses: { 200: { description: "CSV.", content: { "text/csv": { schema: z.string() } } }, 400: errJson("Unknown export."), ...common } });
