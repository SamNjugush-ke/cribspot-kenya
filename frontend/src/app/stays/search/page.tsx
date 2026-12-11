'use client';
// frontend/src/app/stays/page.tsx — BnB Stays search (W4-B3, spec §6.4). Uses GET /stays exactly as Wave 3 built
// it: county, area, dates, guests, stay type, nightly price, amenities, page. With dates, stays that are taken
// are left out and cards show the server's total for those dates; without dates, the one-night price.
// Hosts who are suspended are hidden by the API; hosts with an overdue payment confirmation are shown with
// "Not taking bookings right now" (§17.5).

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SlidersHorizontal, X } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { KENYA_COUNTIES } from '@/lib/constants';
import { dateLabel, kes, plural } from '@/lib/format';
import { addDays, STAY_TYPE_LABEL, todayNairobi, type StayCardItem, type StayType } from '@/lib/stays';
import { StayCard, StayCardSkeleton } from '@/components/stays/StayCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { track } from '@/lib/track';

const KEYS = ['county', 'area', 'checkIn', 'checkOut', 'guests', 'type', 'minPrice', 'maxPrice', 'amenities', 'page'] as const;
type Key = (typeof KEYS)[number];
type Q = Record<Key, string>;
type Result = { page: number; perPage: number; total: number; nights: number; items: StayCardItem[] };
const PER_PAGE = 12;
const select = 'h-10 w-full rounded-lg border border-input bg-white px-3 text-sm';

export default function StaysPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-7xl px-4 py-6" aria-busy="true" />}>
      <StaysSearch />
    </Suspense>
  );
}

function StaysSearch() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const spKey = sp?.toString() ?? '';
  // W7-5 (T-124): one search event per search (consent-gated in track()).
  useEffect(() => track('search', 'BNB'), [spKey]);
  const q = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, sp.get(k) ?? ''])) as Q, [sp]);
  const [data, setData] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [drawer, setDrawer] = useState(false);
  const [amenityNames, setAmenityNames] = useState<string[]>([]);

  const setQuery = useCallback(
    (patch: Partial<Q>, keepPage = false) => {
      const next = { ...q, ...patch };
      if (!keepPage) next.page = '';
      const usp = new URLSearchParams();
      for (const k of KEYS) if (next[k]) usp.set(k, next[k]);
      router.replace(`${pathname}${usp.toString() ? `?${usp}` : ''}`, { scroll: false });
    },
    [q, router, pathname]
  );

  useEffect(() => {
    apiGet<{ name: string; scope?: string }[]>('/amenities').then((r) => {
      if (r.ok && Array.isArray(r.data)) setAmenityNames(r.data.filter((a) => a.scope !== 'RENTAL').map((a) => a.name).sort());
    });
  }, []);

  useEffect(() => {
    let stop = false;
    setLoading(true);
    setError(null);
    const params: Record<string, string> = { perPage: String(PER_PAGE), page: q.page || '1' };
    for (const k of ['county', 'area', 'guests', 'type', 'minPrice', 'maxPrice', 'amenities'] as const) if (q[k]) params[k] = q[k];
    if (q.checkIn && q.checkOut) {
      params.checkIn = q.checkIn;
      params.checkOut = q.checkOut;
    }
    apiGet<Result>('/stays', { params }).then((r) => {
      if (stop) return;
      if (r.ok && r.data) setData(r.data);
      else {
        const body = r.json as { error?: { message?: string } } | null;
        setError(body?.error?.message || r.error || 'We could not load stays.');
      }
      setLoading(false);
    });
    return () => {
      stop = true;
    };
  }, [q, attempt]);

  const datesSet = !!(q.checkIn && q.checkOut);
  const chips = [
    q.county && { key: 'county', label: q.county, clear: { county: '' } },
    q.area && { key: 'area', label: q.area, clear: { area: '' } },
    datesSet && { key: 'dates', label: `${dateLabel(q.checkIn)} – ${dateLabel(q.checkOut)}`, clear: { checkIn: '', checkOut: '' } },
    q.guests && { key: 'guests', label: plural(Number(q.guests), 'guest'), clear: { guests: '' } },
    q.type && { key: 'type', label: STAY_TYPE_LABEL[q.type as StayType] ?? q.type, clear: { type: '' } },
    q.minPrice && { key: 'min', label: `From ${kes(Number(q.minPrice))}/night`, clear: { minPrice: '' } },
    q.maxPrice && { key: 'max', label: `Up to ${kes(Number(q.maxPrice))}/night`, clear: { maxPrice: '' } },
    ...q.amenities.split(',').filter(Boolean).map((a) => ({ key: `am-${a}`, label: a, clear: { amenities: q.amenities.split(',').filter((x) => x && x !== a).join(',') } })),
  ].filter(Boolean) as { key: string; label: string; clear: Partial<Q> }[];

  const place = q.area || q.county;
  const page = Number(q.page || '1');
  const pages = data ? Math.max(1, Math.ceil(data.total / (data.perPage || PER_PAGE))) : 1;
  const dates = { checkIn: q.checkIn, checkOut: q.checkOut, guests: q.guests };
  const filters = <Filters q={q} setQuery={setQuery} amenityNames={amenityNames} />;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{place ? `BnB stays in ${place}` : 'BnB stays across Kenya'}</h1>
          <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
            {loading ? 'Searching…' : data ? `${plural(data.total, 'stay')}${datesSet ? ` available for ${plural(data.nights, 'night')}` : ' · add dates to see totals and availability'}` : ''}
          </p>
        </div>
        <Button variant="outline" className="md:hidden" onClick={() => setDrawer(true)}>
          <SlidersHorizontal className="mr-2 h-4 w-4" aria-hidden /> Filters{chips.length ? ` (${chips.length})` : ''}
        </Button>
      </div>

      {chips.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Active filters">
          {chips.map((c) => (
            <button key={c.key} type="button" onClick={() => setQuery(c.clear)} className="inline-flex items-center gap-1 rounded-full border bg-accent px-3 py-1 text-sm text-accent-foreground">
              {c.label}
              <X className="h-3.5 w-3.5" aria-label={`Remove ${c.label}`} />
            </button>
          ))}
          <button type="button" onClick={() => router.replace(pathname, { scroll: false })} className="text-sm font-medium text-brand-blue hover:underline">
            Clear all
          </button>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-[260px_1fr]">
        <aside className="hidden md:block" aria-label="Filters">
          <div className="sticky top-20 rounded-xl border bg-white p-4">{filters}</div>
        </aside>
        <section aria-label="Results">
          {error ? (
            <div className="rounded-xl border bg-white p-8 text-center">
              <p className="font-medium">{error}</p>
              <Button className="mt-3" onClick={() => setAttempt((a) => a + 1)}>
                Try again
              </Button>
            </div>
          ) : loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <StayCardSkeleton key={i} />
              ))}
            </div>
          ) : !data?.items.length ? (
            <div className="rounded-xl border bg-white p-8 text-center">
              <p className="text-lg font-semibold">{datesSet ? 'No stays are free for those dates' : 'No stays match this search'}</p>
              <p className="mt-1 text-sm text-muted-foreground">{datesSet ? 'Try other dates or a wider area.' : 'Try a wider area or fewer filters.'}</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {data.items.map((s, i) => (
                  <StayCard key={s.id} item={s} dates={dates} priority={i < 3} />
                ))}
              </div>
              {pages > 1 && (
                <nav className="mt-6 flex items-center justify-center gap-3" aria-label="Pages">
                  <Button variant="outline" disabled={page <= 1} onClick={() => setQuery({ page: String(page - 1) }, true)}>
                    Previous
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    Page {page} of {pages}
                  </span>
                  <Button variant="outline" disabled={page >= pages} onClick={() => setQuery({ page: String(page + 1) }, true)}>
                    Next
                  </Button>
                </nav>
              )}
            </>
          )}
        </section>
      </div>

      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent side="left" className="w-[88vw] max-w-sm overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Filters</SheetTitle>
          </SheetHeader>
          <div className="mt-4">{filters}</div>
          <Button className="mt-6 w-full" onClick={() => setDrawer(false)}>
            Show {data ? plural(data.total, 'stay') : 'results'}
          </Button>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Filters({ q, setQuery, amenityNames }: { q: Q; setQuery: (p: Partial<Q>) => void; amenityNames: string[] }) {
  const today = todayNairobi();
  const [area, setArea] = useState(q.area);
  const [checkIn, setCheckIn] = useState(q.checkIn);
  const [checkOut, setCheckOut] = useState(q.checkOut);
  const [min, setMin] = useState(q.minPrice);
  const [max, setMax] = useState(q.maxPrice);
  const [dateError, setDateError] = useState<string | null>(null);
  useEffect(() => {
    setArea(q.area);
    setCheckIn(q.checkIn);
    setCheckOut(q.checkOut);
    setMin(q.minPrice);
    setMax(q.maxPrice);
  }, [q.area, q.checkIn, q.checkOut, q.minPrice, q.maxPrice]);

  const applyDates = (ci: string, co: string) => {
    setDateError(null);
    if (!ci && !co) return setQuery({ checkIn: '', checkOut: '' });
    if (!ci || !co) return; // wait for both
    if (co <= ci) return setDateError('Check-out must be after check-in.');
    setQuery({ checkIn: ci, checkOut: co });
  };
  const amenities = q.amenities.split(',').filter(Boolean);
  const toggleAmenity = (a: string) => setQuery({ amenities: (amenities.includes(a) ? amenities.filter((x) => x !== a) : [...amenities, a]).join(',') });
  const applyPrice = () => setQuery({ minPrice: min.replace(/\D/g, ''), maxPrice: max.replace(/\D/g, '') });

  return (
    <div className="space-y-4">
      <div>
        <Label htmlFor="s-county">County</Label>
        <select id="s-county" className={select} value={q.county} onChange={(e) => setQuery({ county: e.target.value })}>
          <option value="">Anywhere in Kenya</option>
          {KENYA_COUNTIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="s-area">Area</Label>
        <Input id="s-area" value={area} placeholder="e.g. Karen" onChange={(e) => setArea(e.target.value)} onBlur={() => setQuery({ area: area.trim() })} onKeyDown={(e) => e.key === 'Enter' && setQuery({ area: area.trim() })} />
      </div>
      <fieldset>
        <legend className="text-sm font-medium">Dates</legend>
        <div className="mt-1.5 grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="s-in" className="text-xs text-muted-foreground">
              Check-in
            </Label>
            <Input
              id="s-in"
              type="date"
              min={today}
              value={checkIn}
              onChange={(e) => {
                const v = e.target.value;
                setCheckIn(v);
                const co = checkOut && checkOut > v ? checkOut : v ? addDays(v, 1) : '';
                setCheckOut(co);
                applyDates(v, co);
              }}
            />
          </div>
          <div>
            <Label htmlFor="s-out" className="text-xs text-muted-foreground">
              Check-out
            </Label>
            <Input
              id="s-out"
              type="date"
              min={checkIn ? addDays(checkIn, 1) : addDays(today, 1)}
              value={checkOut}
              onChange={(e) => {
                setCheckOut(e.target.value);
                applyDates(checkIn, e.target.value);
              }}
            />
          </div>
        </div>
        {dateError ? (
          <p className="mt-1 text-xs text-red-700" role="alert">
            {dateError}
          </p>
        ) : null}
      </fieldset>
      <div>
        <Label htmlFor="s-guests">Guests</Label>
        <select id="s-guests" className={select} value={q.guests} onChange={(e) => setQuery({ guests: e.target.value })}>
          <option value="">Any</option>
          {Array.from({ length: 16 }, (_, i) => String(i + 1)).map((g) => (
            <option key={g} value={g}>
              {plural(Number(g), 'guest')}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="s-type">Stay type</Label>
        <select id="s-type" className={select} value={q.type} onChange={(e) => setQuery({ type: e.target.value })}>
          <option value="">Any type</option>
          {(Object.keys(STAY_TYPE_LABEL) as StayType[]).map((t) => (
            <option key={t} value={t}>
              {STAY_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      <fieldset>
        <legend className="text-sm font-medium">Nightly price (KES per night)</legend>
        <div className="mt-1.5 grid grid-cols-2 gap-2">
          <Input inputMode="numeric" aria-label="Minimum price per night" placeholder="Min" value={min} onChange={(e) => setMin(e.target.value)} onBlur={applyPrice} onKeyDown={(e) => e.key === 'Enter' && applyPrice()} />
          <Input inputMode="numeric" aria-label="Maximum price per night" placeholder="Max" value={max} onChange={(e) => setMax(e.target.value)} onBlur={applyPrice} onKeyDown={(e) => e.key === 'Enter' && applyPrice()} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">Filters on the nightly rate; totals include fees and discounts.</p>
      </fieldset>
      {amenityNames.length > 0 && (
        <fieldset>
          <legend className="text-sm font-medium">Amenities</legend>
          <div className="mt-1.5 grid max-h-48 gap-1.5 overflow-auto pr-1">
            {amenityNames.map((a) => (
              <label key={a} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 rounded border-input accent-[#004AAD]" checked={amenities.includes(a)} onChange={() => toggleAmenity(a)} />
                {a}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}
