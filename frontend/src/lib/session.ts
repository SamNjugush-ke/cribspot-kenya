'use client';
// frontend/src/lib/session.ts — the signed-in user as the UI sees it (W4-B2). Reads the existing rk_* keys
// (SC-9: names unchanged) and follows sign-in / sign-out in this tab and others.

import { useEffect, useState } from 'react';

export type SessionUser = { id: string; name?: string; email?: string; role?: string };

export const AUTH_EVENT = 'rk:auth';

/** Every key the app stores for a session (including impersonation, T-030). */
const SESSION_KEYS = [
  'rk_token',
  'rk_user',
  'rk_token_impersonator',
  'rk_impersonated_user',
  'rk_impersonator_user',
  'rk_impersonator_token',
  'rk_impersonating',
  'rk_last_activity',
  'rk_last_me_check',
];

export function readSessionUser(): SessionUser | null {
  if (typeof window === 'undefined') return null;
  if (!localStorage.getItem('rk_token')) return null;
  try {
    const raw = localStorage.getItem('rk_user');
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

export function notifyAuthChanged() {
  window.dispatchEvent(new Event(AUTH_EVENT));
}

export function signOut() {
  for (const k of SESSION_KEYS) localStorage.removeItem(k);
  notifyAuthChanged();
}

/** The current user (null when signed out); re-reads on sign-in/out, other tabs and focus. */
export function useSessionUser(): SessionUser | null {
  const [user, setUser] = useState<SessionUser | null>(null);
  useEffect(() => {
    const sync = () => setUser(readSessionUser());
    sync();
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === 'rk_user' || e.key === 'rk_token') sync();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(AUTH_EVENT, sync);
    window.addEventListener('focus', sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(AUTH_EVENT, sync);
      window.removeEventListener('focus', sync);
    };
  }, []);
  return user;
}
