'use client';
// frontend/src/components/landing/StaySearchBar.tsx — W7d (A-64): the BnB Stays hero search, a pill on wide screens
// and a stacked card on phones. Where (suggestions: counties and areas with stays), Check-in and Check-out (one
// Popover with a range Calendar; past days disabled), Guests (a Popover stepper from 1 to the largest stay), Search.
// Submits to /stays/search with today's query names: county or area, checkIn, checkOut, guests.
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { DateRange } from 'react-day-picker';
import { Minus, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { KENYA_COUNTIES } from '@/lib/constants';
import { todayNairobi } from '@/lib/stays';

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const show = (d?: Date) => (d ? d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : 'Add date');

export function StaySearchBar({ places, maxGuests }: { places: string[]; maxGuests: number }) {
  const router = useRouter();
  const id = useId();
  const [where, setWhere] = useState('');
  const [range, setRange] = useState<DateRange | undefined>();
  const [guests, setGuests] = useState(2);
  const [datesOpen, setDatesOpen] = useState(false);
  const top = Math.max(1, maxGuests);
  const g = Math.min(guests, top);
  const today = new Date(`${todayNairobi()}T00:00:00`);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = new URLSearchParams();
    const w = where.trim();
    const county = KENYA_COUNTIES.find((c) => c.toLowerCase() === w.toLowerCase());
    if (county) q.set('county', county);
    else if (w) q.set('area', w);
    if (range?.from && range?.to && range.to > range.from) {
      q.set('checkIn', ymd(range.from));
      q.set('checkOut', ymd(range.to));
    }
    q.set('guests', String(g));
    router.push(`/stays/search?${q}`);
  };

  const cell = 'flex min-w-0 flex-col items-start gap-0.5 px-5 py-2 text-left';
  const label = 'text-xs font-bold text-[#00214F]';
  const value = 'text-[15px] text-[#5F6673]';
  const dateButton = (which: 'in' | 'out') => (
    <PopoverTrigger asChild>
      <button type="button" className={`lp-focus ${cell} rounded-full md:border-l md:border-[#ECEEF1]`}>
        <span className={label}>{which === 'in' ? 'Check-in' : 'Check-out'}</span>
        <span className={(which === 'in' ? range?.from : range?.to) ? 'text-[15px] text-[#1E1E1E]' : value}>{show(which === 'in' ? range?.from : range?.to)}</span>
      </button>
    </PopoverTrigger>
  );

  return (
    <form role="search" aria-label="Search stays" onSubmit={submit} className="lp-staybar grid gap-0.5 bg-white p-2 text-[#1E1E1E] md:grid-cols-[1.4fr_1fr_1fr_.8fr_auto]">
      <div className={cell}>
        <label htmlFor={`${id}-where`} className={label}>
          Where
        </label>
        <input
          id={`${id}-where`}
          list={`${id}-places`}
          value={where}
          onChange={(e) => setWhere(e.target.value)}
          placeholder="Diani, Naivasha, Nanyuki…"
          autoComplete="off"
          className="lp-focus w-full rounded-sm border-0 bg-transparent p-0 text-[15px] font-medium outline-none placeholder:text-[#5F6673]"
        />
        <datalist id={`${id}-places`}>
          {places.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </div>
      <Popover open={datesOpen} onOpenChange={setDatesOpen}>
        {dateButton('in')}
        {dateButton('out')}
        <PopoverContent align="center" className="w-auto p-2">
          <Calendar
            mode="range"
            numberOfMonths={1}
            selected={range}
            onSelect={(r) => {
              setRange(r);
              if (r?.from && r?.to && r.to > r.from) setDatesOpen(false);
            }}
            disabled={{ before: today }}
            defaultMonth={range?.from ?? today}
          />
          <p className="px-2 pb-1 text-xs text-[#4A5160]">Each stay&apos;s calendar shows which nights are free.</p>
        </PopoverContent>
      </Popover>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className={`lp-focus ${cell} rounded-full md:border-l md:border-[#ECEEF1]`}>
            <span className={label}>Guests</span>
            <span className="text-[15px] text-[#1E1E1E]">
              {g} guest{g === 1 ? '' : 's'}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-60">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold" id={`${id}-g`}>
              Guests
            </span>
            <div className="flex items-center gap-3" role="group" aria-labelledby={`${id}-g`}>
              <Button type="button" size="icon" variant="outline" className="h-9 w-9 rounded-full" onClick={() => setGuests(Math.max(1, g - 1))} disabled={g <= 1} aria-label="One guest fewer">
                <Minus className="h-4 w-4" aria-hidden />
              </Button>
              <output aria-live="polite" className="w-6 text-center font-bold">
                {g}
              </output>
              <Button type="button" size="icon" variant="outline" className="h-9 w-9 rounded-full" onClick={() => setGuests(Math.min(top, g + 1))} disabled={g >= top} aria-label="One guest more">
                <Plus className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          </div>
          <p className="mt-2 text-xs text-[#4A5160]">Up to {top} guests on CribSpot today.</p>
        </PopoverContent>
      </Popover>
      <Button type="submit" className="lp-focus h-12 rounded-full px-6 text-[15px] font-bold md:h-auto">
        <Search className="mr-1 h-[18px] w-[18px]" aria-hidden /> Search
      </Button>
    </form>
  );
}
