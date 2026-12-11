'use client';
// frontend/src/components/landing/CountyExplorer.tsx — W7d (A-64), keeps S-4: ten county tiles with live rental
// counts; a tile opens (Radix Collapsible) the county's constituencies: "All (N)", then each constituency with its
// count (GET /api/properties/stats/constituencies), each a link to the rental search.
import Link from 'next/link';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { apiGet } from '@/lib/api';
import type { CountyCount } from '@/lib/landing';
import { LandingGrid } from './LandingGrid';
import { cn } from '@/lib/utils';

const plural = (n: number) => `${n.toLocaleString('en-KE')} rental${n === 1 ? '' : 's'}`;

export function CountyExplorer({ counties }: { counties: CountyCount[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [cons, setCons] = useState<Record<string, { name: string; count: number }[]>>({});
  const panelId = 'lp-county-panel';

  const pick = async (county: string) => {
    setOpen((o) => (o === county ? null : county));
    if (!cons[county]) {
      const r = await apiGet<{ name: string; count: number }[]>('/properties/stats/constituencies', { params: { county } });
      setCons((m) => ({ ...m, [county]: Array.isArray(r.data) ? r.data.filter((x) => x.name && x.name !== 'Unknown' && x.count > 0) : [] }));
    }
  };
  const openRow = counties.find((c) => c.county === open);
  const q = (k: Record<string, string>) => `/rentals/search?${new URLSearchParams(k)}`;

  return (
    <Collapsible open={!!openRow}>
      <LandingGrid count={counties.length} phone="two" label="Counties">
        {counties.map((c) => {
          const on = open === c.county;
          return (
            <li key={c.county}>
              <button
                type="button"
                onClick={() => pick(c.county)}
                aria-expanded={on}
                aria-controls={panelId}
                className={cn('lp-focus flex w-full items-center justify-between gap-2.5 rounded-2xl border bg-white px-[18px] py-4 text-left', on ? 'border-brand-blue' : 'border-[#E2E5EA]')}
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <strong className="truncate text-base text-[#1E1E1E]">{c.county}</strong>
                  <span className="text-sm font-semibold text-brand-blue">{plural(c.count)}</span>
                </span>
                <ChevronDown className={cn('h-[18px] w-[18px] shrink-0 text-[#5F6673] transition-transform motion-reduce:transition-none', on && 'rotate-180')} aria-hidden />
              </button>
            </li>
          );
        })}
      </LandingGrid>
      <CollapsibleContent id={panelId} className="mt-3.5 rounded-2xl border border-[#CFE0F7] bg-white p-[18px]">
        {openRow ? (
          <div className="flex flex-col gap-3">
            <strong className="text-[15px] text-[#00214F]">{openRow.county} by constituency</strong>
            <ul className="flex flex-wrap gap-2">
              <li>
                <Link href={q({ county: openRow.county })} className="lp-focus inline-block rounded-full bg-[#EAF3FE] px-3.5 py-2 text-sm font-semibold text-[#00214F] hover:bg-[#d7e8fc]">
                  All ({openRow.count.toLocaleString('en-KE')})
                </Link>
              </li>
              {!cons[openRow.county] ? (
                <li className="py-2 text-sm text-[#4A5160]">Loading…</li>
              ) : (
                cons[openRow.county].map((k) => (
                  <li key={k.name}>
                    <Link href={q({ county: openRow.county, constituency: k.name })} className="lp-focus inline-block rounded-full bg-[#EAF3FE] px-3.5 py-2 text-sm font-semibold text-[#00214F] hover:bg-[#d7e8fc]">
                      {k.name} ({k.count.toLocaleString('en-KE')})
                    </Link>
                  </li>
                ))
              )}
            </ul>
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
