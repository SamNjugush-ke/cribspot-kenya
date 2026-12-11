// backend/src/modules/finance/wallet.routes.ts — W6 (A-55, spec §5–§6): the host's earnings wallet, payout methods and
// withdrawals, mounted at /api/wallet (not behind the BnB switch, so earnings stay reachable). Hosts only
// (`MANAGE_OWN_STAYS`); every action is on the caller's own wallet.
import { Router } from "express";
import { registry, z } from "../../lib/openapi/registry";
import { verifyToken } from "../../middlewares/verifyToken";
import { requireAuth } from "../../middlewares/requireAuth";
import { requirePermission } from "../../middlewares/requirePermission";
import { parse } from "./finance.routes";
import { addPayoutMethod, cancelWithdrawal, listPayoutMethods, removePayoutMethod, requestWithdrawal, statementCsv, walletFor } from "./wallet.service";

export const walletRoutes = Router();
walletRoutes.use(verifyToken, requireAuth, requirePermission("MANAGE_OWN_STAYS"));
const h =
  (fn: (req: import("express").Request, res: import("express").Response) => Promise<unknown>) =>
  (req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) =>
    fn(req, res).catch(next);
const uid = (req: import("express").Request) => req.user!.id;

const password = z.string().min(1).max(200).openapi({ description: "The account password (re-authentication)." });
export const PayoutMethodBodySchema = registry.register(
  "PayoutMethodInput",
  z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("MPESA"), accountName: z.string().trim().min(2).max(120).openapi({ description: "The name the M-PESA number is registered to." }), mpesaPhone: z.string().trim().min(9).max(16), password }),
    z.strictObject({ type: z.literal("BANK"), accountName: z.string().trim().min(2).max(120), bankName: z.string().trim().min(2).max(120), bankBranch: z.string().trim().max(120).optional(), accountNumber: z.string().trim().min(6).max(30), password }),
  ])
);
const PasswordBody = registry.register("PasswordConfirmRequest", z.strictObject({ password }));
export const WithdrawalBodySchema = registry.register(
  "WithdrawalRequest",
  z.strictObject({ amountKes: z.number().int().min(1).max(100_000_000).optional().openapi({ description: "Default: everything available." }), payoutMethodId: z.string().min(1).max(64), password })
);

walletRoutes.get("/", h(async (req, res) => res.json(await walletFor(uid(req)))));
walletRoutes.get("/statement.csv", h(async (req, res) => {
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", 'attachment; filename="cribspot-earnings-statement.csv"');
  res.send(await statementCsv(uid(req)));
}));
walletRoutes.get("/payout-methods", h(async (req, res) => res.json(await listPayoutMethods(uid(req)))));
walletRoutes.post("/payout-methods", h(async (req, res) => res.status(201).json(await addPayoutMethod(req, uid(req), parse(PayoutMethodBodySchema, req.body)))));
walletRoutes.delete("/payout-methods/:id", h(async (req, res) => {
  await removePayoutMethod(req, uid(req), req.params.id, parse(PasswordBody, req.body).password);
  res.status(204).end();
}));
walletRoutes.post("/withdrawals", h(async (req, res) => {
  const out = await requestWithdrawal(req, uid(req), parse(WithdrawalBodySchema, req.body), req.get("idempotency-key") ?? "");
  res.status(out.replay ? 200 : 201).json(out.withdrawal);
}));
walletRoutes.post("/withdrawals/:id/cancel", h(async (req, res) => res.json(await cancelWithdrawal(req, uid(req), req.params.id))));

/* ------------------------------------- docs ------------------------------------- */

const errJson = (d: string) => ({ description: d, content: { "application/json": { schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) } } });
const json = (schema: z.ZodType, d: string) => ({ description: d, content: { "application/json": { schema } } });
const sec = [{ bearerAuth: [] }];
const common = { 401: errJson("Not signed in."), 403: errJson("Not a host, or wrong password (`WRONG_PASSWORD`).") };
const P = z.object({ id: z.string() });
export const PayoutMethodSchema = registry.register(
  "PayoutMethod",
  z.object({ id: z.string(), type: z.enum(["MPESA", "BANK"]), accountName: z.string(), display: z.string().openapi({ description: "Masked." }), bankName: z.string().nullable(), active: z.boolean(), nameCheck: z.enum(["NOT_NEEDED", "PENDING", "APPROVED", "REJECTED"]), usableFrom: z.string(), usable: z.boolean(), notUsableBecause: z.string().nullable(), createdAt: z.string(), updatedAt: z.string() })
);
export const WithdrawalSchema = registry.register(
  "Withdrawal",
  z.object({ id: z.string(), amountKes: z.number().int(), status: z.enum(["REQUESTED", "APPROVED", "PROCESSING", "PAID", "FAILED", "REJECTED", "CANCELLED"]), provider: z.enum(["MANUAL", "MPESA_B2C"]), method: z.looseObject({}), reference: z.string().nullable(), rejectReason: z.string().nullable(), createdAt: z.string(), paidAt: z.string().nullable(), cancelledAt: z.string().nullable(), chargesDeductedKes: z.number().int().openapi({ description: "Transfer charges deducted when CribSpot does not bear them (A-59)." }), receivedKes: z.number().int() })
);
const WalletSchema = registry.register(
  "HostWallet",
  z.object({
    tiles: z.object({ pendingKes: z.number().int(), availableKes: z.number().int(), inWithdrawalKes: z.number().int(), paidOutKes: z.number().int(), feesKes: z.number().int(), debtKes: z.number().int() }),
    minWithdrawalKes: z.number().int(),
    canWithdraw: z.boolean(),
    blockers: z.array(z.string()).openapi({ description: "Why a withdrawal cannot be requested now, in plain words." }),
    payoutMethods: z.array(PayoutMethodSchema),
    bookings: z.array(z.looseObject({})),
    withdrawals: z.array(WithdrawalSchema),
  })
);
const doc = (method: "get" | "post" | "delete", path: string, summary: string, description: string, extra: object) =>
  registry.registerPath({ method, path, tags: ["Host wallet"], summary, description, security: sec, ...extra } as never);
doc("get", "/api/wallet", "My earnings (pay now through CribSpot)", "Tiles (pending with release dates, available, in withdrawal, paid out, CribSpot fees, any debt), per-booking lines, withdrawals, and whether a withdrawal can be requested now (with the reasons when not).", { responses: { 200: json(WalletSchema, "Wallet."), ...common } });
doc("get", "/api/wallet/statement.csv", "Earnings statement (CSV)", "Every movement on my earnings balances.", { responses: { 200: { description: "CSV.", content: { "text/csv": { schema: z.string() } } }, ...common } });
doc("get", "/api/wallet/payout-methods", "My payout methods", "Masked. Separate from the payment methods guests see.", { responses: { 200: json(z.array(PayoutMethodSchema), "Methods."), ...common } });
doc("post", "/api/wallet/payout-methods", "Add a payout method", "Needs the password; emails the host; usable after `payments.payoutCoolingOffHours` (0 = at once). A host's first method waits for an admin name check. Bank numbers are encrypted.", {
  request: { body: { required: true, content: { "application/json": { schema: PayoutMethodBodySchema } } } },
  responses: { 201: json(PayoutMethodSchema, "Added."), 400: errJson("Invalid details."), 503: errJson("Bank encryption not configured."), ...common },
});
doc("delete", "/api/wallet/payout-methods/{id}", "Remove a payout method", "Needs the password; emails the host. Not while a withdrawal to it is open (409).", {
  request: { params: P, body: { required: true, content: { "application/json": { schema: PasswordBody } } } },
  responses: { 204: { description: "Removed." }, 404: errJson("Not found."), 409: errJson("In use."), ...common },
});
doc("post", "/api/wallet/withdrawals", "Request a withdrawal", "Needs the password and an `Idempotency-Key` header (a replay returns the same withdrawal, 200). Amount from `payments.minWithdrawalKes` (at least KES 1) up to what is available; refused while the host owes CribSpot (409 `HOST_IN_DEBT`), is suspended, has `payments.maxOpenWithdrawals` open (409 `WITHDRAWAL_OPEN`), or the method is in its security wait or name check (409 `METHOD_NOT_USABLE`). Rate-limited (429). Posts 2100 → 2200; status REQUESTED.", {
  request: { headers: z.object({ "idempotency-key": z.string() }), body: { required: true, content: { "application/json": { schema: WithdrawalBodySchema } } } },
  responses: { 201: json(WithdrawalSchema, "Requested."), 200: json(WithdrawalSchema, "Replay."), 400: errJson("Below the minimum or over available."), 404: errJson("Method not found."), 409: errJson("Not allowed now."), 429: errJson("Too many requests."), ...common },
});
doc("post", "/api/wallet/withdrawals/{id}/cancel", "Cancel a waiting withdrawal", "Only while REQUESTED; the amount is available again.", { request: { params: P }, responses: { 200: json(WithdrawalSchema, "Cancelled."), 409: errJson("No longer waiting."), ...common } });
