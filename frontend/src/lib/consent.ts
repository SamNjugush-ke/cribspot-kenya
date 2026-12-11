'use client';
// frontend/src/lib/consent.ts — W7-5 (T-124): the visitor's choice about non-essential storage and requests.
// "analytics": Google Analytics, CribSpot's own visit counts (POST /api/events) and personalised ads.
// "essential": only what the site needs to work (sign-in token, preferences). No choice yet: nothing non-essential.
// A-61 (W7c): ads on content pages run for everyone, non-personalised unless the choice is "analytics".
import { useEffect, useState } from 'react';

export type Consent = 'analytics' | 'essential';
const KEY = 'cs_consent';
const EVENT = 'cs-consent-changed';

export function readConsent(): Consent | null {
  if (typeof window === 'undefined') return null;
  try {
    const v = window.localStorage.getItem(KEY);
    return v === 'analytics' || v === 'essential' ? v : null;
  } catch {
    return null;
  }
}

/** Saves the choice (null clears it, so the banner asks again) and tells every listener on the page. */
export function setConsent(v: Consent | null) {
  try {
    if (v) window.localStorage.setItem(KEY, v);
    else window.localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: v }));
}

/** The current choice; `undefined` until read on the client (never renders consent-gated content on the server). */
export function useConsent(): Consent | null | undefined {
  const [c, setC] = useState<Consent | null | undefined>(undefined);
  useEffect(() => {
    setC(readConsent());
    const on = () => setC(readConsent());
    window.addEventListener(EVENT, on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener(EVENT, on);
      window.removeEventListener('storage', on);
    };
  }, []);
  return c;
}

export const analyticsAllowed = () => readConsent() === 'analytics';
