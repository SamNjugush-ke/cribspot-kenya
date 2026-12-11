'use client';
// frontend/src/components/landing/StayKinds.tsx — W7d (A-64): "Kinds of stay" chips (a Radix ToggleGroup, single
// choice) filtering the weekend cards below on the client. Only kinds that at least one card belongs to are shown.
import { useMemo, useState } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { STAY_KINDS, type LandingCard } from '@/lib/landing';
import { LandingGrid } from './LandingGrid';
import { ListingTile } from './ListingTile';

const ICON: Record<string, string> = {
  'All stays': 'M4 6h16M4 12h16M4 18h16',
  'Entire places': 'M4 21V9l8-5 8 5v12M9 21v-6h6v6',
  'Private rooms': 'M3 18v-6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v6M3 18h18',
  Cottages: 'M3 21V11l9-7 9 7v10M3 21h18',
  'Safari and camps': 'M3 20 12 4l9 16zM12 20v-6',
};

export function StayKinds({ cards, children }: { cards: LandingCard[]; children: React.ReactNode }) {
  const kinds = useMemo(() => ['All stays', ...STAY_KINDS.filter((k) => cards.some((c) => c.kinds?.includes(k)))], [cards]);
  const [kind, setKind] = useState('All stays');
  const shown = kind === 'All stays' ? cards : cards.filter((c) => c.kinds?.includes(kind));
  return (
    <>
      {kinds.length > 1 ? (
        <section className="lp-wrap pb-2 pt-7" aria-label="Kinds of stay">
          <ToggleGroup type="single" value={kind} onValueChange={(v) => v && setKind(v)} aria-label="Kinds of stay" className="lp-chips flex justify-start gap-2 overflow-x-auto pb-1">
            {kinds.map((k) => (
              <ToggleGroupItem
                key={k}
                value={k}
                className="lp-focus h-auto flex-none gap-2 rounded-full border border-[#D7DCE3] bg-white px-4 py-2.5 text-sm font-semibold text-[#1E1E1E] hover:bg-[#F4F7FB] hover:text-[#1E1E1E] data-[state=on]:border-brand-blue data-[state=on]:bg-brand-blue data-[state=on]:text-white"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden>
                  <path d={ICON[k]} />
                </svg>
                {k}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </section>
      ) : null}
      <section className="lp-wrap pb-12 pt-5" aria-labelledby="lp-weekend">
        {children}
        <LandingGrid count={shown.length} label="Stays">
          {shown.map((c, i) => (
            <li key={c.id}>
              <ListingTile card={c} kind="stay" priority={i < 5} />
            </li>
          ))}
        </LandingGrid>
      </section>
    </>
  );
}
