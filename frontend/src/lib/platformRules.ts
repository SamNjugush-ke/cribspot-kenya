'use client';
// frontend/src/lib/platformRules.ts — W5b (SC-21): the platform's rules and limits, read once per page load from
// GET /api/settings/public and cached. Every rule text uses these values through the formatters below, never a
// literal. Until the answer arrives the defaults are used (the same defaults the server uses).
import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';

export type PolicyKey = 'FLEXIBLE' | 'MODERATE' | 'FIRM';
export type PolicyTerms = { fullRefundHours: number; laterRefundPercent: number };
export type PlatformRules = {
  bnb: {
    timing: { hostAnswerHours: number; paymentHours: number; hostConfirmHours: number; refundAutoConfirmDays: number; paymentOutcomeDays: number; maxPendingRequests: number };
    policies: Record<PolicyKey, PolicyTerms>;
  };
  listings: {
    rentMinKes: number;
    rentMaxKes: number;
    descriptionMinChars: number;
    bathroomsAboveBedrooms: number;
    bedrooms: Record<'RESIDENTIAL' | 'SINGLE_ROOM' | 'COMMERCIAL', { min: number; max: number }>;
    /** Admin only (not in the public payload). */
    contactRevealsPerVisitorPerHour?: number;
    contactRevealsPerListingPerHour?: number;
  };
  coupons: { priceFloorKes: number };
  /** W6 (spec §13): pay now, wallet and withdrawals. */
  payments: { releaseDelayDays: number; minWithdrawalKes: number; payoutCoolingOffHours: number; maxOpenWithdrawals: number; cribspotBearsMpesaCharges: boolean; b2cPayoutsEnabled?: boolean };
  /** W6 (spec §7): the processing fee in force (public; bookings keep the fee fixed at acceptance). */
  currentFee?: FeeSchedule;
};
export type FeeBand = { upToKes: number | null; type: 'PERCENT' | 'FLAT'; percentBp?: number; flatKes?: number };
export type FeeSchedule = { version: number; type: 'PERCENT' | 'FLAT' | 'RANGES'; percentBp: number | null; flatKes: number | null; bands: FeeBand[] | null; minFeeKes: number | null; maxFeeKes: number | null; description: string };

export const RULE_DEFAULTS: PlatformRules = {
  bnb: {
    timing: { hostAnswerHours: 6, paymentHours: 6, hostConfirmHours: 6, refundAutoConfirmDays: 7, paymentOutcomeDays: 7, maxPendingRequests: 6 },
    policies: { FLEXIBLE: { fullRefundHours: 24, laterRefundPercent: 0 }, MODERATE: { fullRefundHours: 120, laterRefundPercent: 0 }, FIRM: { fullRefundHours: 336, laterRefundPercent: 50 } },
  },
  listings: {
    rentMinKes: 1000,
    rentMaxKes: 1000000,
    descriptionMinChars: 30,
    bathroomsAboveBedrooms: 3,
    bedrooms: { RESIDENTIAL: { min: 1, max: 10 }, SINGLE_ROOM: { min: 0, max: 1 }, COMMERCIAL: { min: 0, max: 0 } },
  },
  coupons: { priceFloorKes: 1 },
  payments: { releaseDelayDays: 7, minWithdrawalKes: 500, payoutCoolingOffHours: 48, maxOpenWithdrawals: 1, cribspotBearsMpesaCharges: true },
  currentFee: { version: 1, type: 'PERCENT', percentBp: 400, flatKes: null, bands: null, minFeeKes: null, maxFeeKes: null, description: '4%' },
};

/** The fee on an amount under a schedule (same rule as the server's computeFee; the server's figure is binding). */
export function computeFee(s: Omit<FeeSchedule, 'version' | 'description'>, amountKes: number): number {
  if (amountKes <= 0) return 0;
  const pct = (bp: number) => Math.round((amountKes * bp) / 10_000);
  let fee = 0;
  if (s.type === 'PERCENT') fee = pct(s.percentBp ?? 0);
  else if (s.type === 'FLAT') fee = s.flatKes ?? 0;
  else {
    const bands = s.bands ?? [];
    const band = bands.find((b) => b.upToKes === null || amountKes <= b.upToKes) ?? bands[bands.length - 1];
    if (band) fee = band.type === 'PERCENT' ? pct(band.percentBp ?? 0) : band.flatKes ?? 0;
  }
  if (s.minFeeKes != null) fee = Math.max(fee, s.minFeeKes);
  if (s.maxFeeKes != null) fee = Math.min(fee, s.maxFeeKes);
  return Math.max(0, Math.min(fee, amountKes));
}

let cached: PlatformRules = RULE_DEFAULTS;
let loaded = false;
let pending: Promise<PlatformRules> | null = null;
const listeners = new Set<(r: PlatformRules) => void>();

/** Loads the rules once per page load (later calls share the answer). */
export function loadPlatformRules(): Promise<PlatformRules> {
  if (loaded) return Promise.resolve(cached);
  pending ??= apiGet<PlatformRules>('/settings/public').then((r) => {
    if (r.ok && r.data) {
      cached = r.data;
      loaded = true;
      listeners.forEach((l) => l(cached));
    }
    pending = null;
    return cached;
  });
  return pending;
}
/** The rules as known now (defaults until loaded). For synchronous checks. */
export const currentRules = () => cached;
/** After an admin saves, the next read comes from the server. */
export function forgetPlatformRules() {
  loaded = false;
}

/** The rules for a component; it re-renders when they arrive. */
export function usePlatformRules(): PlatformRules {
  const [rules, setRules] = useState<PlatformRules>(cached);
  useEffect(() => {
    listeners.add(setRules);
    void loadPlatformRules().then(setRules);
    return () => {
      listeners.delete(setRules);
    };
  }, []);
  return rules;
}

/** "6 hours", "1 hour", "1 day", "5 days", "immediately". */
export function formatHours(hours: number): string {
  if (hours <= 0) return 'immediately';
  if (hours % 24 === 0) return `${hours / 24} day${hours === 24 ? '' : 's'}`;
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}
export const formatDuration = formatHours;
export const formatDays = (days: number) => formatHours(days * 24);
/** "within 6 hours" / "at once" (for 0). */
export const within = (hours: number) => (hours <= 0 ? 'at once' : `within ${formatHours(hours)}`);

/** The guest-facing sentence for a cancellation policy, from its terms. */
export function policySentence(t: PolicyTerms): string {
  const later = t.laterRefundPercent > 0 ? `; ${t.laterRefundPercent}% after that` : '';
  if (t.fullRefundHours <= 0) return `Full refund whenever you cancel before check-in${later}.`;
  return `Full refund if you cancel at least ${formatHours(t.fullRefundHours)} before check-in${later}.`;
}
