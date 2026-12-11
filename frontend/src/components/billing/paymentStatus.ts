// Checkout payment-status rules (W1-16, H-021).
// A payment is successful when the server says SUCCESS, with or without an M-PESA receipt:
// payments confirmed by the reconcile job (lost callback) have no transactionCode.

export type PaymentStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'EXPIRED';
export type CheckoutOutcome = 'pending' | 'success' | 'failed' | 'expired';

/** Poll /api/payments/mine every 3 seconds … */
export const POLL_INTERVAL_MS = 3_000;
/** … for up to 3 minutes per waiting period. */
export const POLL_WINDOW_MS = 3 * 60_000;

export function outcomeOf(status: PaymentStatus | string | null | undefined): CheckoutOutcome {
  switch (status) {
    case 'SUCCESS':
      return 'success';
    case 'FAILED':
      return 'failed';
    case 'EXPIRED':
      return 'expired';
    default:
      return 'pending';
  }
}
