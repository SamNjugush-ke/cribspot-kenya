'use client';
// Small shared pieces for reservation screens (guest and host): the status badge (text, never colour alone)
// and a deadline line. Deadlines come from the server; the "in N hours" hint is only a reading aid.
import { Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { STATUS, TONE_CLASS, displayStatus, type Reservation, type ReservationStatus } from '@/lib/reservations';
import { dateTimeLabel } from '@/lib/format';

/** Pass `r` to show legacy refunded bookings as "Refunded" (CF-1); `status` alone shows that status. */
export function StatusBadge({ status, r, className }: { status?: ReservationStatus; r?: Pick<Reservation, 'status' | 'cancellation'>; className?: string }) {
  const s = STATUS[r ? displayStatus(r) : (status as ReservationStatus)];
  return <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', TONE_CLASS[s.tone], className)}>{s.label}</span>;
}

function relative(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return 'deadline passed — refreshing shortly';
  // U-15: round to whole minutes first, so 5 h 59.6 min reads "6 h", never "5 h 60 min".
  const total = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `about ${m} min left`;
  return m ? `about ${h} h ${m} min left` : `about ${h} h left`;
}

export function Deadline({ label, at }: { label: string; at: string | null | undefined }) {
  if (!at) return null;
  return (
    <p className="flex items-center gap-2 text-sm">
      <Clock className="h-4 w-4 shrink-0 text-amber-700" aria-hidden />
      <span>
        <span className="font-medium">
          {label} {dateTimeLabel(at)}
        </span>{' '}
        <span className="text-muted-foreground">({relative(at)})</span>
      </span>
    </p>
  );
}
