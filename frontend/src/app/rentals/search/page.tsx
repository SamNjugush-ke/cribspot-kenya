'use client';
// frontend/src/app/rentals/page.tsx — Rentals search (W4-B3, spec §6.2, D-27). Anywhere in Kenya, no default
// place. Filters are the API's own (GET /properties): county → constituency → area, unit type, bedrooms,
// monthly rent, amenities, featured. Results are newest first (the only order the API offers). The URL holds
// the search, so it can be shared and restored; /browse, /counties/*, /areas/* and /featured redirect here.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SlidersHorizontal, X } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { amenityLabel, KENYA_ADMIN, KENYA_COUNTIES } from '@/lib/constants';
import { UNIT_TYPE_OPTIONS } from '@/lib/listingRules';
import { kes, plural } from '@/lib/format';
import { RentalCard, RentalCardSkeleton, type RentalCardItem } from '@/components/rentals/RentalCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { track } from '@/lib/track';

type AdminMap = Record<string, { constituencies: Record<string, { wards: string[] }> }>;
const ADMIN = KENYA_ADMIN as unknown as AdminMap;
const KEYS = ['county', 'constituency', 'area', 'type', 'beds', 'min', 'max', 'amenities', 'featured', 'page'] as const;
type Key = (typeof KEYS)[number];
type Q = Record<Key, string>;
const PER_PAGE = 12;
const BEDS = ['0', '1', '2', '3', '4', '5'];

type Page = { items: RentalCardItem[]; total: number; page: number; pages: number };
type AreaSuggestion = { area: string; county: string; constituency: string; ward: string; label: string };

const select = 'h-10 w-full rounded-lg border border-input bg-white px-3 text-sm disabled:bg-secondary disabled:text-muted-foreground';

export default function RentalsPage() {
  return (
    <Suspense fallback={<ResultsSkeleton />}>
      <RentalsSearch />
    </Suspense>
  );
}

function readQuery(sp: URLSearchParams): Q {
  const q = Object.fromEntries(KEYS.map((k) => [k, sp.get(k) ?? ''])) as Q;
  // Older links and the previous homepage search used other names.
  if (!q.area) q.area = sp.get('ward') ?? sp.get('location') ?? '';
  if (!q.beds) q.beds = sp.get('bedrooms') ?? '';
  if (!q.min) q.min = sp.get('minPrice') ?? '';
  if (!q.max) q.max = sp.get('maxPrice') ?? '';
  return q;
}

function RentalsSearch() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const spKey = sp?.toString() ?? '';
  // W7-5 (T-124): one search event per search (consent-gated in track()).
  useEffect(() => track('search', 'RENTALS'), [spKey]);
  const q = useMemo(() => readQuery(new URLSearchParams(sp.toString())), [sp]);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [amenityNames, setAmenityNames] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);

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
      if (r.ok && Array.isArray(r.data)) setAmenityNames(r.data.filter((a) => a.scope !== 'STAY').map((a) => a.name).sort());
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const params: Record<string, string> = { status: 'PUBLISHED', page: q.page || '1', limit: String(PER_PAGE) };
    if (q.county) params.county = q.county;
    if (q.constituency) params.constituency = q.constituency;
    if (q.area) params.area = q.area;
    if (q.type) params.type = q.type;
    if (q.beds) params.bedrooms = q.beds;
    if (q.min) params.minPrice = q.min;
    if (q.max) params.maxPrice = q.max;
    if (q.amenities) params.amenities = q.amenities;
    if (q.featured === 'true') params.featured = 'true';
    apiGet<Page>('/properties', { params }).then((r) => {
      if (cancelled) return;
      if (r.ok && r.data) setData({ items: r.data.items ?? [], total: r.data.total ?? 0, page: r.data.page ?? 1, pages: r.data.pages ?? 1 });
      else setError(r.error || 'We could not load rentals.');
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [q, attempt]);

  const chips = [
    q.county && { key: 'county', label: q.county, clear: { county: '', constituency: '', area: '' } },
    q.constituency && { key: 'constituency', label: q.constituency, clear: { constituency: '', area: '' } },
    q.area && { key: 'area', label: q.area, clear: { area: '' } },
    q.type && { key: 'type', label: q.type, clear: { type: '' } },
    q.beds && { key: 'beds', label: `${q.beds} bedroom${q.beds === '1' ? '' : 's'}`, clear: { beds: '' } },
    q.min && { key: 'min', label: `From ${kes(Number(q.min))}`, clear: { min: '' } },
    q.max && { key: 'max', label: `Up to ${kes(Number(q.max))}`, clear: { max: '' } },
    ...q.amenities.split(',').filter(Boolean).map((a) => ({ key: `am-${a}`, label: amenityLabel(a), clear: { amenities: q.amenities.split(',').filter((x) => x && x !== a).join(',') } })),
    q.featured === 'true' && { key: 'featured', label: 'Featured only', clear: { featured: '' } },
  ].filter(Boolean) as { key: string; label: string; clear: Partial<Q> }[];

  const place = [q.area, q.constituency, q.county].filter(Boolean)[0];
  const title = place ? `Rentals in ${place}` : 'Rentals across Kenya';
  const page = Number(q.page || '1');

  const filters = <Filters q={q} setQuery={setQuery} amenityNames={amenityNames} />;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
            {loading ? 'Searching…' : data ? `${plural(data.total, 'home')} for rent · newest first` : ''}
          </p>
        </div>
        <Button variant="outline" className="md:hidden" onClick={() => setDrawer(true)}>
          <SlidersHorizontal className="mr-2 h-4 w-4" aria-hidden /> Filters{chips.length ? ` (${chips.length})` : ''}
        </Button>
      </div>

      {chips.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Active filters">
          {chips.map((c) => (
            <button key={c.key} type="button" onClick={() => setQuery(c.clear)} className="inline-flex items-center gap-1 rounded-full border bg-accent px-3 py-1 text-sm text-accent-foreground hover:bg-accent/70">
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
            <ResultsGrid>
              {Array.from({ length: 6 }).map((_, i) => (
                <RentalCardSkeleton key={i} />
              ))}
            </ResultsGrid>
          ) : !data?.items.length ? (
            <div className="rounded-xl border bg-white p-8 text-center">
              <p className="text-lg font-semibold">No rentals match this search</p>
              <p className="mt-1 text-sm text-muted-foreground">Try a wider area, a higher budget or fewer filters.</p>
              {chips.length > 0 && (
                <Button variant="outline" className="mt-4" onClick={() => router.replace(pathname, { scroll: false })}>
                  Clear all filters
                </Button>
              )}
            </div>
          ) : (
            <>
              <ResultsGrid>
                {data.items.map((p, i) => (
                  <RentalCard key={p.id} item={p} priority={i < 3} />
                ))}
              </ResultsGrid>
              {data.pages > 1 && (
                <nav className="mt-6 flex items-center justify-center gap-3" aria-label="Pages">
                  <Button variant="outline" disabled={page <= 1} onClick={() => setQuery({ page: String(page - 1) }, true)}>
                    Previous
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    Page {page} of {data.pages}
                  </span>
                  <Button variant="outline" disabled={page >= data.pages} onClick={() => setQuery({ page: String(page + 1) }, true)}>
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
            Show {data ? plural(data.total, 'home') : 'results'}
          </Button>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Filters({ q, setQuery, amenityNames }: { q: Q; setQuery: (p: Partial<Q>) => void; amenityNames: string[] }) {
  const constituencies = q.county ? Object.keys(ADMIN[q.county]?.constituencies ?? {}).sort() : [];
  const [areaText, setAreaText] = useState(q.area);
  const [suggestions, setSuggestions] = useState<AreaSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);
  const [min, setMin] = useState(q.min);
  const [max, setMax] = useState(q.max);
  useEffect(() => setAreaText(q.area), [q.area]);
  useEffect(() => {
    setMin(q.min);
    setMax(q.max);
  }, [q.min, q.max]);

  useEffect(() => {
    if (!open || !areaText.trim()) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(async () => {
      const mine = ++seq.current;
      const r = await apiGet<{ items: AreaSuggestion[] }>('/properties/areas', { params: { q: areaText.trim(), county: q.county, constituency: q.constituency, limit: '8' } });
      if (mine === seq.current) setSuggestions(r.ok ? r.data?.items ?? [] : []);
    }, 250);
    return () => clearTimeout(t);
  }, [areaText, open, q.county, q.constituency]);

  const amenities = q.amenities.split(',').filter(Boolean);
  const toggleAmenity = (a: string) => setQuery({ amenities: (amenities.includes(a) ? amenities.filter((x) => x !== a) : [...amenities, a]).join(',') });
  const applyPrice = () => setQuery({ min: min.replace(/\D/g, ''), max: max.replace(/\D/g, '') });

  return (
    <div className="space-y-4">
      <div>
        <Label htmlFor="f-county">County</Label>
        <select id="f-county" className={select} value={q.county} onChange={(e) => setQuery({ county: e.target.value, constituency: '', area: '' })}>
          <option value="">Anywhere in Kenya</option>
          {KENYA_COUNTIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="f-const">Constituency</Label>
        <select id="f-const" className={select} value={q.constituency} disabled={!q.county} onChange={(e) => setQuery({ constituency: e.target.value, area: '' })}>
          <option value="">{q.county ? 'Any constituency' : 'Choose a county first'}</option>
          {constituencies.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      <div className="relative">
        <Label htmlFor="f-area">Area or estate</Label>
        <Input
          id="f-area"
          value={areaText}
          placeholder="e.g. Kilimani"
          autoComplete="off"
          role="combobox"
          aria-expanded={open && suggestions.length > 0}
          aria-controls="f-area-list"
          onChange={(e) => {
            setAreaText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              setQuery({ area: areaText.trim() });
              setOpen(false);
            }
          }}
        />
        {open && suggestions.length > 0 && (
          <ul id="f-area-list" role="listbox" className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border bg-white shadow-lg">
            {suggestions.map((s, i) => (
              <li key={`${s.label}-${i}`} role="option" aria-selected={false}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left hover:bg-secondary"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setQuery({ area: s.area });
                    setOpen(false);
                  }}
                >
                  <span className="block text-sm font-medium">{s.area}</span>
                  <span className="block text-xs text-muted-foreground">{[s.constituency, s.county].filter(Boolean).join(', ')}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <Label htmlFor="f-type">Unit type</Label>
        <select id="f-type" className={select} value={q.type} onChange={(e) => setQuery({ type: e.target.value })}>
          <option value="">Any type</option>
          {UNIT_TYPE_OPTIONS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="f-beds">Bedrooms</Label>
        <select id="f-beds" className={select} value={q.beds} onChange={(e) => setQuery({ beds: e.target.value })}>
          <option value="">Any</option>
          {BEDS.map((b) => (
            <option key={b} value={b}>
              {b === '0' ? 'No separate bedroom' : `${b} bedroom${b === '1' ? '' : 's'}`}
            </option>
          ))}
        </select>
      </div>
      <fieldset>
        <legend className="text-sm font-medium">Monthly rent (KES)</legend>
        <div className="mt-1.5 grid grid-cols-2 gap-2">
          <Input inputMode="numeric" aria-label="Minimum monthly rent" placeholder="Min" value={min} onChange={(e) => setMin(e.target.value)} onBlur={applyPrice} onKeyDown={(e) => e.key === 'Enter' && applyPrice()} />
          <Input inputMode="numeric" aria-label="Maximum monthly rent" placeholder="Max" value={max} onChange={(e) => setMax(e.target.value)} onBlur={applyPrice} onKeyDown={(e) => e.key === 'Enter' && applyPrice()} />
        </div>
      </fieldset>
      {amenityNames.length > 0 && (
        <fieldset>
          <legend className="text-sm font-medium">Amenities</legend>
          <div className="mt-1.5 grid max-h-48 gap-1.5 overflow-auto pr-1">
            {amenityNames.map((a) => (
              <label key={amenityLabel(a)} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 rounded border-input accent-[#004AAD]" checked={amenities.includes(a)} onChange={() => toggleAmenity(a)} />
                {a}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="h-4 w-4 rounded border-input accent-[#004AAD]" checked={q.featured === 'true'} onChange={(e) => setQuery({ featured: e.target.checked ? 'true' : '' })} />
        Featured listings only
      </label>
    </div>
  );
}

function ResultsGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>;
}

function ResultsSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="mb-6 h-8 w-64 animate-pulse rounded bg-secondary" />
      <ResultsGrid>
        {Array.from({ length: 6 }).map((_, i) => (
          <RentalCardSkeleton key={i} />
        ))}
      </ResultsGrid>
    </div>
  );
}
