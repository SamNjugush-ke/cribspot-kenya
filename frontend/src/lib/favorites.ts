'use client';
// frontend/src/lib/favorites.ts — saved rentals for the signed-in user (GET /favorites/me, POST /favorites/{id}/toggle).
// The saved ids are loaded once per page view and shared by every card, so hearts show the real state.

import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { readSessionUser } from '@/lib/session';

let cache: Set<string> | null = null;
let loading: Promise<Set<string>> | null = null;
const subscribers = new Set<(ids: Set<string>) => void>();

async function load(): Promise<Set<string>> {
  if (cache) return cache;
  if (loading) return loading;
  loading = (async () => {
    const ids = new Set<string>();
    if (readSessionUser()) {
      for (let page = 1; page <= 10; page++) {
        const r = await apiGet<{ items?: { id?: string; propertyId?: string }[]; pagination?: { totalPages?: number } }>('/favorites/me', { params: { page, perPage: 50 } });
        if (!r.ok) break;
        for (const f of r.data?.items ?? []) {
          const id = f.propertyId ?? f.id;
          if (id) ids.add(id);
        }
        if (page >= (r.data?.pagination?.totalPages ?? 1)) break;
      }
    }
    cache = ids;
    loading = null;
    return ids;
  })();
  return loading;
}

export function useFavorites() {
  const [ids, setIds] = useState<Set<string>>(cache ?? new Set());
  useEffect(() => {
    const sub = (s: Set<string>) => setIds(new Set(s));
    subscribers.add(sub);
    load().then(sub);
    return () => {
      subscribers.delete(sub);
    };
  }, []);

  /** Returns false when the visitor must sign in first. */
  const toggle = useCallback(async (propertyId: string): Promise<boolean> => {
    if (!readSessionUser()) return false;
    const r = await apiPost<{ favorited?: boolean }>(`/favorites/${propertyId}/toggle`, {});
    if (!r.ok) {
      notify(r.error || 'Could not update your saved listings.', 'error');
      return true;
    }
    const next = new Set(cache ?? []);
    if (r.data?.favorited) next.add(propertyId);
    else next.delete(propertyId);
    cache = next;
    subscribers.forEach((s) => s(next));
    notify(r.data?.favorited ? 'Saved to your list.' : 'Removed from your saved list.', 'success');
    return true;
  }, []);

  return { ids, toggle };
}
