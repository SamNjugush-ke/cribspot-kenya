// backend/src/modules/finance/payoutProvider.ts — W6 (A-55, spec §6): how withdrawals leave CribSpot.
//
// MANUAL (built): an admin sends the money by hand and records it after the review (Mark paid).
// MPESA_B2C (interface only, not built): automatic M-PESA payouts need a B2C-enabled Paybill (OD-2, P-track). The
// setting `payments.b2cPayoutsEnabled` cannot be switched on (validation refuses it), so this provider is never chosen;
// its methods refuse, so nothing can pretend to have paid. The ledger postings stay the same when it is built.
import { PayoutProviderKind } from "@prisma/client";
import { DomainError } from "../../lib/http/errors";
import type { PlatformRules } from "../settings/platformRules";

export type PayoutRequest = { withdrawalId: string; amountKes: number; destination: { type: "MPESA" | "BANK"; phone?: string | null; accountNumber?: string | null; accountName: string } };
export interface PayoutProvider {
  kind: PayoutProviderKind;
  /** Starts the transfer. MANUAL: nothing to start (the admin sends it). */
  send(req: PayoutRequest): Promise<{ started: boolean; providerRef?: string }>;
  /** Handles the provider's asynchronous result (B2C ResultURL). */
  handleResult(body: unknown): Promise<{ withdrawalId: string; ok: boolean } | null>;
  /** Asks the provider for the final state of a transfer. */
  query(providerRef: string): Promise<"PAID" | "FAILED" | "PENDING">;
}

export const manualProvider: PayoutProvider = {
  kind: PayoutProviderKind.MANUAL,
  async send() {
    return { started: false };
  },
  async handleResult() {
    return null;
  },
  async query() {
    return "PENDING";
  },
};

const notAvailable = () => new DomainError("B2C_NOT_AVAILABLE", 501, "Automatic M-PESA payouts are not available yet.");
export const mpesaB2cProvider: PayoutProvider = {
  kind: PayoutProviderKind.MPESA_B2C,
  async send() {
    throw notAvailable();
  },
  async handleResult() {
    throw notAvailable();
  },
  async query() {
    throw notAvailable();
  },
};

export function payoutProvider(rules: Pick<PlatformRules, "payments">): PayoutProvider {
  return rules.payments.b2cPayoutsEnabled ? mpesaB2cProvider : manualProvider;
}
