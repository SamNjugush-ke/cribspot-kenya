'use client';
// frontend/src/lib/hostStays.ts — host-side BnB types and small hooks (W4-B5). The BnB area of the lister /
// host workspace exists only while BnB is switched on (§16.9, §17.9): every BnB route answers 404 when off.
import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import type { PublicStay } from '@/lib/stays';

export type StayStatus = 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED' | 'SUSPENDED' | 'ARCHIVED';
export type HostStay = PublicStay & {
  status: StayStatus;
  publishedAt: string | null;
  suspendedReason: string | null;
  exactLat: number | null;
  exactLng: number | null;
  mapLink: string | null;
  estate: string | null;
  building: string | null;
  floor: string | null;
  houseNumber: string | null;
  checkInDetails: string | null;
  publishProblems: { field: string; code: string; message: string }[];
};

export type HostStatus = {
  takingBookings: boolean;
  overdue: { id: string; code: string; hostConfirmDueAt: string | null; totalKes: number }[];
  suspended: boolean;
  suspendedUntil: string | null;
  reviewFlagged: boolean;
};

export const STAY_STATUS_LABEL: Record<StayStatus, string> = { DRAFT: 'Draft', PUBLISHED: 'Published', UNPUBLISHED: 'Unpublished', SUSPENDED: 'Suspended by CribSpot', ARCHIVED: 'Archived' };

let bnbCache: Promise<boolean> | null = null;
/** Is BnB Stays switched on? (public search answers 404 when it is off). Cached per page load. */
export function useBnbEnabled(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    bnbCache ??= apiGet('/stays', { params: { perPage: 1 } }).then((r) => r.ok);
    let live = true;
    bnbCache.then((v) => live && setOn(v));
    return () => {
      live = false;
    };
  }, []);
  return on;
}

/** The signed-in host's booking status (§17.5): overdue payment confirmations, suspension. */
export function useHostStatus(enabled = true) {
  const [status, setStatus] = useState<HostStatus | null>(null);
  useEffect(() => {
    if (!enabled) return;
    apiGet<HostStatus>('/host/status').then((r) => r.ok && r.data && setStatus(r.data));
  }, [enabled]);
  return status;
}
