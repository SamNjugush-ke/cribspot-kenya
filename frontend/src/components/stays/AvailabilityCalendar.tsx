'use client';
// frontend/src/components/stays/AvailabilityCalendar.tsx — date-range picker for one stay (W4-B3, spec §6.1/§6.5).
// Uses the stay's real blocked ranges (GET /stays/{id}/availability). Nights are half-open [start, end): a
// night is taken when start ≤ night < end. Check-out may fall on the first night of a later booking, so
// back-to-back stays are possible. Past dates (Nairobi) are not selectable. Keyboard: Tab to a day, Enter.

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { addDays, todayNairobi } from '@/lib/stays';

type Range = { start: string; end: string };
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function monthDays(year: number, month: number): (string | null)[] {
  const first = new Date(Date.UTC(year, month, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const n = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const out: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= n; d++) out.push(new Date(Date.UTC(year, month, d)).toISOString().slice(0, 10));
  return out;
}

export function AvailabilityCalendar({
  blocked,
  checkIn,
  checkOut,
  onChange,
  months = 2,
}: {
  blocked: Range[];
  checkIn: string;
  checkOut: string;
  onChange: (checkIn: string, checkOut: string) => void;
  months?: number;
}) {
  const today = todayNairobi();
  const [cursor, setCursor] = useState(() => {
    const base = checkIn || today;
    return { y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) - 1 };
  });
  const isTaken = useMemo(() => (night: string) => blocked.some((r) => r.start <= night && night < r.end), [blocked]);
  /** Can the stay run from `from` (check-in) to `to` (check-out)? Every night in between must be free. */
  const free = (from: string, to: string) => {
    for (let d = from; d < to; d = addDays(d, 1)) if (isTaken(d)) return false;
    return true;
  };

  const pick = (day: string) => {
    if (!checkIn || checkOut || day <= checkIn) {
      if (isTaken(day)) return; // cannot start on a taken night
      onChange(day, '');
      return;
    }
    if (free(checkIn, day)) onChange(checkIn, day);
    else onChange(isTaken(day) ? '' : day, '');
  };

  const shown = Array.from({ length: months }, (_, i) => {
    const m = cursor.m + i;
    return { y: cursor.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 };
  });
  const canPrev = `${cursor.y}-${String(cursor.m + 1).padStart(2, '0')}` > today.slice(0, 7);
  const move = (delta: number) => setCursor(({ y, m }) => ({ y: y + Math.floor((m + delta) / 12), m: (((m + delta) % 12) + 12) % 12 }));

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" onClick={() => move(-1)} disabled={!canPrev} aria-label="Previous month" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border disabled:opacity-40">
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </button>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {!checkIn ? 'Choose your check-in date' : !checkOut ? 'Now choose your check-out date' : 'Dates selected'}
        </p>
        <button type="button" onClick={() => move(1)} aria-label="Next month" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border">
          <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className={cn('grid gap-4', months > 1 && 'sm:grid-cols-2')}>
        {shown.map(({ y, m }, idx) => (
          <div key={`${y}-${m}`} className={cn(idx > 0 && 'hidden sm:block')}>
            <p className="mb-1 text-center text-sm font-semibold">{new Date(Date.UTC(y, m, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</p>
            <div className="grid grid-cols-7 text-center text-xs text-muted-foreground" aria-hidden>
              {WEEK.map((w) => (
                <span key={w} className="py-1">
                  {w}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-y-1" role="group" aria-label={`Dates in ${new Date(Date.UTC(y, m, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`}>
              {monthDays(y, m).map((d, i) => {
                if (!d) return <span key={`e${i}`} />;
                const past = d < today;
                const taken = isTaken(d);
                const selectedEnd = d === checkIn || d === checkOut;
                const inRange = checkIn && checkOut && d > checkIn && d < checkOut;
                // A taken night can still be a check-out day (the guest leaves that morning).
                const disabled = past || (taken && !(checkIn && !checkOut && d > checkIn && free(checkIn, d)));
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={disabled}
                    onClick={() => pick(d)}
                    aria-pressed={!!selectedEnd || !!inRange}
                    aria-label={`${new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}${taken ? ', booked' : ''}${past ? ', past' : ''}`}
                    className={cn(
                      'mx-auto flex h-9 w-9 items-center justify-center rounded-full text-sm',
                      selectedEnd && 'bg-brand-blue font-semibold text-white',
                      inRange && 'rounded-none bg-accent text-brand-blue',
                      !selectedEnd && !inRange && !disabled && 'hover:bg-secondary',
                      taken && !selectedEnd && 'text-muted-foreground line-through',
                      past && 'text-muted-foreground/50'
                    )}
                  >
                    {Number(d.slice(8))}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-brand-blue" aria-hidden /> Your dates
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="line-through">14</span> Booked or blocked
        </span>
        {checkIn || checkOut ? (
          <button type="button" onClick={() => onChange('', '')} className="ml-auto font-medium text-brand-blue hover:underline">
            Clear dates
          </button>
        ) : null}
      </div>
    </div>
  );
}
