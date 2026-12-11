'use client';
// frontend/src/lib/stayFavorites.ts — W7f (A-66): saved stays for the signed-in user, the rental favourites pattern
// for BnB stays (GET /stay-favorites/me, POST|DELETE /stay-favorites/{id}). The saved ids are loaded once per page
// view and shared by every heart.
import { useCallback, useEffect, useState } from 'react';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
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
        const r = await apiGet<{ items?: { stayId: string }[]; total?: number; perPage?: number }>('/stay-favorites/me', { params: { page, perPage: 50 } });
        if (!r.ok) break;
        for (const f of r.data?.items ?? []) ids.add(f.stayId);
        if (page * 50 >= (r.data?.total ?? 0)) break;
      }
    }
    cache = ids;
    loading = null;
    return ids;
  })();
  return loading;
}

export function useStayFavorites() {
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
  const toggle = useCallback(async (stayId: string): Promise<boolean> => {
    if (!readSessionUser()) return false;
    const saved = (cache ?? new Set()).has(stayId);
    const r = saved ? await apiDelete(`/stay-favorites/${stayId}`) : await apiPost(`/stay-favorites/${stayId}`, {});
    if (!r.ok) {
      notify(r.error || 'Could not update your saved stays.', 'error');
      return true;
    }
    const next = new Set(cache ?? []);
    if (saved) next.delete(stayId);
    else next.add(stayId);
    cache = next;
    subscribers.forEach((s) => s(next));
    notify(saved ? 'Removed from your saved stays.' : 'Saved to your list.', 'success');
    return true;
  }, []);

  return { ids, toggle };
}
