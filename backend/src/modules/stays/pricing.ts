// backend/src/modules/stays/pricing.ts — stay dates and server-side pricing (A-49 §17.2, D-10, D-11).
// Dates are Africa/Nairobi calendar dates, half-open [checkIn, checkOut); stored as Postgres DATE.
// Total = nightly × nights + one-off fees − one-off discounts, never below 0. Computed only here.
import { DomainError } from "../../lib/http/errors";

export const TZ = "Africa/Nairobi";
const DAY = 86_400_000;
export const MAX_NIGHTS = 365;
export const BOOKING_HORIZON_DAYS = 730;

/** Today's calendar date in Nairobi, as YYYY-MM-DD. */
export function todayNairobi(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** "YYYY-MM-DD" → the UTC-midnight Date Prisma stores in a DATE column. */
export function toDate(ymd: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) throw new DomainError("VALIDATION_ERROR", 400, "Dates must be YYYY-MM-DD.");
  const d = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== ymd) throw new DomainError("VALIDATION_ERROR", 400, "That date does not exist.");
  return d;
}

export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const nightsBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY);
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

/**
 * The instant a Nairobi-local date at HH:MM happens (Nairobi is UTC+3 all year, no daylight saving).
 * Used for completion (checkout date-time) and policy deadlines (check-in date-time).
 */
export function nairobiInstant(date: Date, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(date.getTime() + ((h || 0) * 60 + (m || 0) - 180) * 60_000);
}

/** Validates a stay range; returns the parsed dates and the number of nights. */
export function stayRange(checkIn: string, checkOut: string, now = new Date()) {
  const a = toDate(checkIn);
  const b = toDate(checkOut);
  const nights = nightsBetween(a, b);
  if (nights < 1) throw new DomainError("INVALID_DATES", 400, "Check-out must be after check-in.");
  if (nights > MAX_NIGHTS) throw new DomainError("INVALID_DATES", 400, `A stay can be at most ${MAX_NIGHTS} nights.`);
  const today = toDate(todayNairobi(now));
  if (a < today) throw new DomainError("INVALID_DATES", 400, "Check-in cannot be in the past.");
  if (nightsBetween(today, a) > BOOKING_HORIZON_DAYS) throw new DomainError("INVALID_DATES", 400, "Dates can be booked up to two years ahead.");
  return { checkIn: a, checkOut: b, nights };
}

export type ChargeLine = { label: string; kind: "FEE" | "DISCOUNT"; amountKes: number };

export function priceStay(nightlyPriceKes: number, nights: number, charges: ChargeLine[]) {
  const subtotalKes = nightlyPriceKes * nights;
  const fees = charges.filter((c) => c.kind === "FEE");
  const discounts = charges.filter((c) => c.kind === "DISCOUNT");
  const feesKes = fees.reduce((s, c) => s + c.amountKes, 0);
  const discountsKes = discounts.reduce((s, c) => s + c.amountKes, 0);
  return {
    nights,
    nightlyPriceKes,
    subtotalKes,
    fees: fees.map(({ label, amountKes }) => ({ label, amountKes })),
    discounts: discounts.map(({ label, amountKes }) => ({ label, amountKes })),
    feesKes,
    discountsKes,
    totalKes: Math.max(0, subtotalKes + feesKes - discountsKes),
  };
}
