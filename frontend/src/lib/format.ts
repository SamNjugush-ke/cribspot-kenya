// frontend/src/lib/format.ts — display formats (W4, §18). Money is always "KES 25,000" (never "KES Ksh").
import { formatKenyanPhone, normaliseKenyanMsisdn } from './phone';

const kesFmt = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 0 });

export function kes(amount: number | null | undefined): string {
  const n = Number(amount);
  return Number.isFinite(n) ? `KES ${kesFmt.format(Math.round(n))}` : "KES —";
}

/** Rentals: "KES 25,000/month". */
export const perMonth = (amount: number | null | undefined) => `${kes(amount)}/month`;
/** BnB: "KES 4,500/night". */
export const perNight = (amount: number | null | undefined) => `${kes(amount)}/night`;

/** "12 Mar 2027" from "2027-03-12" (calendar dates are Nairobi dates; shown as-is, no time-zone shift). */
export function dateLabel(ymd: string | null | undefined): string {
  if (!ymd) return "—";
  const d = new Date(`${String(ymd).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? String(ymd) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "21 Nov 2026, 14:05" in Nairobi time, for backend deadlines and timestamps. */
export function dateTimeLabel(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * U-22: one location line without repeats, e.g. "Kilimani, Dagoretti North, Nairobi" — parts are split on
 * commas and compared ignoring case, so "Kilimani" given as area, location and ward appears once.
 */
export function placeLine(parts: (string | null | undefined)[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    for (const piece of String(part ?? "").split(",")) {
      const t = piece.trim();
      const k = t.toLowerCase();
      if (t && !seen.has(k)) {
        seen.add(k);
        out.push(t);
      }
    }
  }
  return out.join(", ");
}

/** U-22: "2 bedrooms", "Bedsitter/Studio" for 0, nothing for shops, offices and warehouses. */
export function bedroomsText(type: string | null | undefined, bedrooms: number | null | undefined, short = false): string | null {
  const t = String(type ?? "").trim().toLowerCase();
  if (["shop", "office", "warehouse"].includes(t)) return null;
  if (bedrooms == null) return null;
  if (bedrooms === 0) return t === "hostel" ? "Hostel room" : "Bedsitter/Studio";
  return short ? `${bedrooms} bed` : `${bedrooms} bedroom${bedrooms === 1 ? "" : "s"}`;
}

/** U-32: "22 Nov 2026" — the Nairobi calendar day of an instant (timestamps, not stay dates). */
export function dayLabel(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
}

/** U-32: "11:42" in Nairobi time. */
export function timeLabel(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
}

/** CF-3 / W6c: "+254 712 345 678" — the shared phone standard (lib/phone.ts). */
export function kePhone(raw: string | null | undefined): string {
  return formatKenyanPhone(raw);
}
/** Digits in international form (254…), for tel: and WhatsApp links. */
export function phoneDigits(raw: string | null | undefined): string {
  return normaliseKenyanMsisdn(raw ?? '') ?? (raw ?? '').replace(/\D+/g, '');
}
