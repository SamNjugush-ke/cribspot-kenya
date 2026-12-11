'use client';
// frontend/src/lib/track.ts — W7-5 (T-124): first-party funnel events from the browser, sent ONLY with analytics
// consent. Ids only: a random visit id kept in sessionStorage, the event name, the service and the listing or stay id.
import { API_ORIGIN } from './apiOrigin';
import { analyticsAllowed } from './consent';

export type TrackService = 'RENTALS' | 'BNB' | 'SALE';
type BrowserEvent = 'hub_service_chosen' | 'search' | 'listing_viewed';

function sessionId(): string {
  try {
    let id = window.sessionStorage.getItem('cs_sid');
    if (!id) {
      const b = new Uint8Array(12);
      crypto.getRandomValues(b);
      id = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      window.sessionStorage.setItem('cs_sid', id);
    }
    return id;
  } catch {
    return 'nostorage_' + Math.random().toString(36).slice(2).padEnd(16, '0');
  }
}

export function track(name: BrowserEvent, service: TrackService, subjectId?: string | null) {
  if (typeof window === 'undefined' || !analyticsAllowed()) return;
  const body = JSON.stringify({ name, service, sessionId: sessionId(), ...(subjectId && /^[A-Za-z0-9_-]{1,64}$/.test(subjectId) ? { subjectId } : {}) });
  fetch(`${API_ORIGIN}/api/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => undefined);
}
