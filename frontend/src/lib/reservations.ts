// frontend/src/lib/reservations.ts — BnB reservation view types, plain-language statuses and which actions a
// guest or host may take in each state (§17.4). The server is the authority: these rules only decide which
// buttons to offer; every action is checked again by the API, and its answer is shown as it is.

export type ReservationStatus =
  | 'REQUESTED'
  | 'AWAITING_PAYMENT'
  | 'PAYMENT_SUBMITTED'
  | 'CONFIRMED'
  | 'COMPLETED'
  | 'DECLINED'
  | 'EXPIRED'
  | 'CANCELLATION_REFUND_PENDING'
  | 'CANCELLED_BY_GUEST'
  | 'CANCELLED_BY_HOST'
  | 'CANCELLED_BY_ADMIN'
  | 'NO_SHOW'
  | 'DISPUTED'
  | 'REFUNDED';
export type PaymentMode = 'PAY_NOW' | 'PAY_ON_ARRIVAL' | 'PAY_AT_CHECKOUT';

export type Reservation = {
  id: string;
  code: string;
  status: ReservationStatus;
  paymentMode: PaymentMode | null;
  /** W7f (A-66): coverPhotoUrl — the stay's first photo (`/uploads/...`) or null. */
  listing: { id: string; slug: string; title: string; county: string | null; area: string | null; approxLat: number | null; approxLng: number | null; coverPhotoUrl?: string | null };
  guestId: string;
  hostId: string;
  checkIn: string;
  checkOut: string;
  checkInTime: string;
  checkOutTime: string;
  nights: number;
  guests: number;
  price: { nightlyPriceKes: number; subtotalKes: number; feesKes: number; discountsKes: number; totalKes: number; lines: { label: string; kind: 'FEE' | 'DISCOUNT'; amountKes: number }[] | null };
  cancellationPolicy: 'FLEXIBLE' | 'MODERATE' | 'FIRM';
  /** W5b: the thresholds this booking was given (snapshot at request). */
  policyTerms: { fullRefundHours: number; laterRefundPercent: number };
  guestMessage: string | null;
  paymentReference: string | null;
  deadlines: { hostResponseBy: string | null; paymentBy: string | null; hostConfirmationBy: string | null };
  cancellation: {
    cancelledAt: string;
    by: 'GUEST' | 'HOST' | 'ADMIN' | 'SYSTEM' | null;
    wasPaid: boolean | null;
    reversalExpected: boolean | null;
    reversalReference: string | null;
    reasonCode: string | null;
    reasonText: string | null;
    refundEntitledKes: number | null;
    refundConfirmedAt: string | null;
    refundAutoConfirmed: boolean | null;
  } | null;
  declineReason: string | null;
  paymentOutcome: 'PAID' | 'NOT_PAID' | 'PAYMENT_UNCONFIRMED_BY_HOST' | null;
  privateDetails: {
    exactLat: number | null;
    exactLng: number | null;
    mapLink: string | null;
    estate: string | null;
    building: string | null;
    floor: string | null;
    houseNumber: string | null;
    checkInDetails: string | null;
  } | null;
  /** W6 (A-55): pay now through CribSpot. Fee, net and release date are for the host and admins only. */
  payNow?: {
    collectedViaCribSpot: boolean;
    totalKes: number;
    feeKes: number | null;
    hostNetKes: number | null;
    releaseAt: string | null;
    releasedAt: string | null;
    latestPayment: StayPayment | null;
    paid: boolean;
  } | null;
  createdAt: string;
  updatedAt: string;
};
export type StayPayment = { id: string; status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'EXPIRED'; amountKes: number; phone: string; receipt: string | null; failureReason: string | null; disposition: string | null; createdAt: string; completedAt: string | null };

/** A new idempotency key per payment attempt. */
export function newAttemptKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export type PaymentMethodView = {
  id: string;
  type: 'MPESA_PAYBILL' | 'MPESA_TILL' | 'MPESA_SEND_MONEY' | 'BANK_TRANSFER';
  label: string | null;
  businessNumber: string | null;
  accountReference: string | null;
  tillNumber: string | null;
  phoneNumber: string | null;
  accountName: string | null;
  bankName: string | null;
  bankBranch: string | null;
  bankAccountNumber: string | null;
  instructions: string | null;
  isActive: boolean;
};
export type Instructions = { reservationId: string; paymentMode: PaymentMode | null; methods: PaymentMethodView[]; warning: string };

export const METHOD_LABEL: Record<PaymentMethodView['type'], string> = {
  MPESA_PAYBILL: 'M-PESA Paybill',
  MPESA_TILL: 'M-PESA Till (Buy Goods)',
  MPESA_SEND_MONEY: 'M-PESA Send Money',
  BANK_TRANSFER: 'Bank transfer',
};

export const PAYMENT_MODE_LABEL: Record<PaymentMode, string> = {
  PAY_NOW: 'Pay now',
  PAY_ON_ARRIVAL: 'Pay on arrival',
  PAY_AT_CHECKOUT: 'Pay at check-out',
};

type Tone = 'info' | 'waiting' | 'good' | 'neutral' | 'bad';
export const STATUS: Record<ReservationStatus, { label: string; tone: Tone; guest: string; host: string }> = {
  REQUESTED: { label: 'Request sent', tone: 'waiting', guest: 'Waiting for the host to answer. The dates are held for you meanwhile. Do not pay anything yet.', host: 'A guest has asked to book. Accept or decline before the deadline, or the request expires.' },
  AWAITING_PAYMENT: { label: 'Awaiting payment', tone: 'waiting', guest: 'The host accepted. Pay the host using the details below, then enter the payment reference before the deadline.', host: 'Waiting for the guest to pay you and enter the payment reference.' },
  PAYMENT_SUBMITTED: { label: 'Payment sent', tone: 'waiting', guest: 'You entered a payment reference. The host is checking that the money arrived.', host: 'The guest says they paid. Check your account and confirm, or decline with the reversal reference if you are sending it back.' },
  CONFIRMED: { label: 'Confirmed', tone: 'good', guest: 'Your stay is confirmed. The address and check-in details are below.', host: 'This stay is confirmed.' },
  COMPLETED: { label: 'Completed', tone: 'neutral', guest: 'This stay has ended.', host: 'This stay has ended.' },
  DECLINED: { label: 'Declined', tone: 'bad', guest: 'The host declined this request. The dates are free again.', host: 'You declined this request.' },
  EXPIRED: { label: 'Expired', tone: 'bad', guest: 'This request expired before it was completed. The dates are free again.', host: 'This request expired before it was completed.' },
  CANCELLATION_REFUND_PENDING: { label: 'Refund pending', tone: 'waiting', guest: 'This booking is cancelled and a refund is due to you. Confirm here once you receive it.', host: 'This booking is cancelled and a refund is due to the guest.' },
  CANCELLED_BY_GUEST: { label: 'Cancelled by guest', tone: 'neutral', guest: 'You cancelled this booking.', host: 'The guest cancelled this booking.' },
  CANCELLED_BY_HOST: { label: 'Cancelled by host', tone: 'bad', guest: 'The host cancelled this booking.', host: 'You cancelled this booking.' },
  CANCELLED_BY_ADMIN: { label: 'Cancelled by CribSpot', tone: 'bad', guest: 'CribSpot cancelled this booking.', host: 'CribSpot cancelled this booking.' },
  NO_SHOW: { label: 'No-show', tone: 'bad', guest: 'The host recorded that you did not arrive.', host: 'You recorded that the guest did not arrive.' },
  REFUNDED: { label: 'Refunded', tone: 'neutral', guest: 'This booking was cancelled and your refund is recorded as received.', host: 'This booking was cancelled and the guest’s refund is recorded as received.' },
  DISPUTED: { label: 'In dispute', tone: 'bad', guest: 'A dispute is open. A CribSpot admin will review it and contact both of you.', host: 'A dispute is open. A CribSpot admin will review it and contact both of you.' },
};

export const TONE_CLASS: Record<Tone, string> = {
  info: 'bg-accent text-brand-blue',
  waiting: 'bg-amber-100 text-amber-900',
  good: 'bg-green-100 text-green-900',
  neutral: 'bg-secondary text-foreground',
  bad: 'bg-red-100 text-red-900',
};

export const GUEST_REASONS: { code: string; label: string }[] = [
  { code: 'CHANGE_OF_PLANS', label: 'My plans changed' },
  { code: 'FOUND_ANOTHER_PLACE', label: 'I found another place' },
  { code: 'EMERGENCY', label: 'An emergency' },
  { code: 'HOST_ASKED', label: 'The host asked me to cancel' },
  { code: 'OTHER', label: 'Something else' },
];
export const HOST_REASONS: { code: string; label: string }[] = [
  { code: 'DOUBLE_BOOKED_ELSEWHERE', label: 'Booked elsewhere for these dates' },
  { code: 'PROPERTY_UNAVAILABLE', label: 'The place is not available' },
  { code: 'GUEST_ASKED', label: 'The guest asked me to cancel' },
  { code: 'EMERGENCY', label: 'An emergency' },
  { code: 'OTHER', label: 'Something else' },
];

const DISPUTABLE: ReservationStatus[] = ['PAYMENT_SUBMITTED', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLATION_REFUND_PENDING', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_HOST', 'CANCELLED_BY_ADMIN', 'REFUNDED'];
const GUEST_SEES_INSTRUCTIONS: ReservationStatus[] = ['AWAITING_PAYMENT', 'PAYMENT_SUBMITTED', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'DISPUTED'];

export const guestCan = (r: Pick<Reservation, 'status' | 'cancellation'> & { payNow?: Reservation['payNow'] }) => ({
  /** Legacy manual reference: only bookings accepted before pay now went through CribSpot. */
  submitPayment: r.status === 'AWAITING_PAYMENT' && !r.payNow,
  /** W6: "Pay KES X with M-PESA". */
  payWithMpesa: r.status === 'AWAITING_PAYMENT' && !!r.payNow,
  cancelDirect: r.status === 'REQUESTED' || r.status === 'AWAITING_PAYMENT',
  cancelWithQuestions: r.status === 'PAYMENT_SUBMITTED' || r.status === 'CONFIRMED',
  confirmRefund: r.status === 'CANCELLATION_REFUND_PENDING' && !!r.cancellation?.reversalReference,
  dispute: DISPUTABLE.includes(r.status),
  seeInstructions: GUEST_SEES_INSTRUCTIONS.includes(r.status) && !r.payNow,
});

export const ACTIVE: ReservationStatus[] = ['REQUESTED', 'AWAITING_PAYMENT', 'PAYMENT_SUBMITTED'];
export const UPCOMING: ReservationStatus[] = ['CONFIRMED'];

/** Trip pages accept the id or the human code (notifications link to the code). */
export const isCode = (s: string) => /^CS-[A-Z0-9]{4,}$/i.test(s);

/**
 * U-10: the status sentence, corrected once the host has recorded the refund (the guest then confirms it).
 */
export function statusLine(r: Pick<Reservation, 'status' | 'cancellation'> & { payNow?: Reservation['payNow'] }, who: 'guest' | 'host' | 'admin'): string {
  if (r.payNow && r.status === 'AWAITING_PAYMENT') return who === 'guest' ? 'The host accepted. Pay with M-PESA below before the deadline; your booking is confirmed as soon as the payment arrives.' : 'Waiting for the guest to pay CribSpot by M-PESA. The booking confirms itself when the payment arrives.';
  if (r.status === 'CANCELLATION_REFUND_PENDING') {
    const sent = !!r.cancellation?.reversalReference;
    if (r.payNow?.collectedViaCribSpot) {
      if (who !== 'guest') return sent ? 'CribSpot sent the refund. Waiting for the guest to confirm they received it.' : 'This booking is cancelled. CribSpot refunds the guest from the payment it holds; there is nothing for you to send.';
      return sent ? 'This booking is cancelled and CribSpot sent your refund. Did you receive it? Answer below.' : 'This booking is cancelled. CribSpot is sending your refund to the M-PESA number you paid from.';
    }
    if (who !== 'guest') return sent ? 'Refund recorded. Waiting for the guest to confirm they received it.' : 'This booking is cancelled and a refund is due to the guest. Send it, then record its reference.';
    return sent ? 'This booking is cancelled and the refund was sent. Did you receive it? Answer below.' : 'This booking is cancelled and a refund is due to you. Waiting for the host to send it.';
  }
  const shown = displayStatus(r);
  if (shown === 'REFUNDED') return `${refundedNote(r)}.`;
  return STATUS[shown][who === 'admin' ? 'host' : who];
}

const CANCELLED_STATUSES: ReservationStatus[] = ['CANCELLED_BY_GUEST', 'CANCELLED_BY_HOST', 'CANCELLED_BY_ADMIN'];
const BY_LABEL = { GUEST: 'the guest', HOST: 'the host', ADMIN: 'CribSpot', SYSTEM: 'CribSpot' } as const;

/**
 * CF-1 (A-53): the status to show. REFUNDED from the server; bookings cancelled before W5 whose refund was
 * already confirmed (CANCELLED_BY_* with `refundConfirmedAt`) are shown as Refunded too — display only.
 */
export function displayStatus(r: Pick<Reservation, 'status' | 'cancellation'>): ReservationStatus {
  if (CANCELLED_STATUSES.includes(r.status) && r.cancellation?.refundConfirmedAt) return 'REFUNDED';
  return r.status;
}

/** "Refunded on 4 Dec 2026, confirmed by the guest · cancelled by the host". */
export function refundedNote(r: Pick<Reservation, 'cancellation'>): string {
  const c = r.cancellation;
  if (!c?.refundConfirmedAt) return 'Refunded';
  const when = new Date(c.refundConfirmedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Nairobi' });
  const how = c.refundAutoConfirmed ? 'recorded automatically, without an answer in time' : 'confirmed by the guest';
  return `Refunded on ${when}, ${how}${c.by ? ` · cancelled by ${BY_LABEL[c.by]}` : ''}`;
}

/** Statuses after which nothing changes without someone acting again (no background refresh needed). */
const SETTLED: ReservationStatus[] = ['DECLINED', 'EXPIRED', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_HOST', 'CANCELLED_BY_ADMIN', 'NO_SHOW', 'REFUNDED'];
export const isSettled = (s: ReservationStatus) => SETTLED.includes(s);

