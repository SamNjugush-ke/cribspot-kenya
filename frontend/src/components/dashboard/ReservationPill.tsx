'use client';
// W7e (A-65): a reservation's status as a StatusPill (words, never colour alone), from the existing STATUS map.
import { STATUS, displayStatus, PAYMENT_MODE_LABEL, type Reservation } from '@/lib/reservations';
import { kes } from '@/lib/format';
import { StatusPill, type Tone } from './blocks';

const TONE: Record<string, Tone> = { info: 'blue', waiting: 'amber', good: 'green', neutral: 'grey', bad: 'red' };

export function ReservationPill({ r }: { r: Pick<Reservation, 'status' | 'cancellation'> }) {
  const s = STATUS[displayStatus(r)];
  return <StatusPill tone={TONE[s.tone] ?? 'grey'}>{s.label}</StatusPill>;
}

/**
 * The payment line of a trip or reservation: the timing the host chose (now with M-PESA through CribSpot, on
 * arrival, or at check-out) and the total; "Paid" only when the API says the pay-now payment arrived.
 */
export function paymentLine(r: Pick<Reservation, 'paymentMode' | 'price' | 'payNow'>): string {
  const total = kes(r.price.totalKes);
  if (r.payNow?.paid) return `Paid, ${total}`;
  if (!r.paymentMode) return `${total} total`;
  if (r.paymentMode === 'PAY_NOW') return `Pay now with M-PESA, ${total}`;
  return `${PAYMENT_MODE_LABEL[r.paymentMode]}, ${total}`;
}
