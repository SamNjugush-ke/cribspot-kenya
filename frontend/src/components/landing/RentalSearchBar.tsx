'use client';
// frontend/src/components/landing/RentalSearchBar.tsx — W7d (A-64): the Rentals hero search. Location uses the
// existing area suggestions (GET /api/properties/areas); Type and Max rent are Radix selects. Submits to
// /rentals/search with today's query names: county, constituency, area, type, max.
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiGet } from '@/lib/api';
import { KENYA_COUNTIES } from '@/lib/constants';
import { RENTAL_TYPES } from '@/lib/landing';

type Suggestion = { area: string; county: string; constituency: string; label: string };

const MAX_RENTS = [10000, 15000, 20000, 30000, 50000, 100000];
const ANY = 'any';

export function RentalSearchBar() {
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState('');
  const [type, setType] = useState(ANY);
  const [max, setMax] = useState(ANY);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    clearTimeout(timer.current);
    const q = text.trim();
    if (q.length < 2) return setSuggestions([]);
    timer.current = setTimeout(async () => {
      const r = await apiGet<{ items: Suggestion[] }>('/properties/areas', { params: { q, limit: '8' } });
      setSuggestions(r.ok ? r.data?.items ?? [] : []);
    }, 200);
    return () => clearTimeout(timer.current);
  }, [text]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = new URLSearchParams();
    const t = text.trim();
    const picked = suggestions.find((s) => s.label.toLowerCase() === t.toLowerCase());
    const county = KENYA_COUNTIES.find((c) => c.toLowerCase() === t.toLowerCase());
    if (picked) {
      if (picked.county) q.set('county', picked.county);
      if (picked.constituency) q.set('constituency', picked.constituency);
      if (picked.area) q.set('area', picked.area);
    } else if (county) q.set('county', county);
    else if (t) q.set('area', t);
    if (type !== ANY) q.set('type', type);
    if (max !== ANY) q.set('max', max);
    router.push(`/rentals/search${q.toString() ? `?${q}` : ''}`);
  };

  const cell = 'flex min-w-0 flex-col gap-0.5 rounded-xl px-3.5 py-2.5';
  const label = 'text-xs font-bold text-[#00214F]';
  return (
    <form role="search" aria-label="Search rentals" onSubmit={submit} className="lp-searchcard grid gap-1 rounded-[18px] border border-[#E2E5EA] bg-white p-2 md:grid-cols-[1.5fr_1fr_1fr_auto]">
      <div className={cell}>
        <label htmlFor={`${id}-loc`} className={label}>
          Location
        </label>
        <input
          id={`${id}-loc`}
          list={`${id}-places`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="County, area or estate"
          autoComplete="off"
          className="lp-focus w-full rounded-sm border-0 bg-transparent p-0 text-[15px] font-medium text-[#1E1E1E] outline-none placeholder:text-[#5F6673]"
        />
        <datalist id={`${id}-places`}>
          {suggestions.map((s) => (
            <option key={s.label} value={s.label} />
          ))}
        </datalist>
      </div>
      <div className={`${cell} md:border-l md:border-[#ECEEF1]`}>
        <span id={`${id}-type-l`} className={label}>
          Type
        </span>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger aria-labelledby={`${id}-type-l`} className="lp-focus h-auto border-0 p-0 text-[15px] shadow-none focus:ring-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any type</SelectItem>
            {RENTAL_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {t}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={`${cell} md:border-l md:border-[#ECEEF1]`}>
        <span id={`${id}-max-l`} className={label}>
          Max rent
        </span>
        <Select value={max} onValueChange={setMax}>
          <SelectTrigger aria-labelledby={`${id}-max-l`} className="lp-focus h-auto border-0 p-0 text-[15px] shadow-none focus:ring-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any budget</SelectItem>
            {MAX_RENTS.map((m) => (
              <SelectItem key={m} value={String(m)}>
                Up to KES {m.toLocaleString('en-KE')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button type="submit" className="lp-focus h-12 rounded-xl px-[22px] text-[15px] font-bold md:h-auto">
        <Search className="mr-1 h-[18px] w-[18px]" aria-hidden /> Search
      </Button>
    </form>
  );
}
