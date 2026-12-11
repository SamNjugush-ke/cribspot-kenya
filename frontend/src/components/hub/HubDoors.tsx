'use client';
// frontend/src/components/hub/HubDoors.tsx — W7c (A-63): the hub's three panels, Rent · Stay · Own, each ONE link
// (an overlay link named "Rent: Browse rentals" …). Layout and motion are CSS (globals.css, "Hub landing"):
//   ≥ 1024 px  three full-height panels; hover or focus grows one to HUB_HOVER_GROW, the other two stay equal;
//   768–1023   three equal panels, no growth; the sample card only on tall screens;
//   < 768      three equal bands (title, one line, a white pill, the arrow).
// The sample card and the pill are aria-hidden: display only, nothing inside them is interactive.
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { track as trackEvent } from '@/lib/track';
import type { HubDoor } from '@/lib/hub';
import { HubPhoto } from './HubPhoto';

/** Design value (approved hub design), not a business figure: how much a hovered panel grows against the others. */
export const HUB_HOVER_GROW = 1.5;

const EVENT_SERVICE = { rent: 'RENTALS', stay: 'BNB', sale: 'SALE' } as const;

function Arrow({ size = 36 }: { size?: number }) {
  return (
    <span className="hub-arrow" aria-hidden style={{ width: size, height: size }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    </span>
  );
}

function Icon({ id, size = 28 }: { id: HubDoor['id']; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinejoin: 'round' as const };
  if (id === 'rent')
    return (
      <svg {...p}>
        <path d="M4 21V9l8-5 8 5v12" />
        <path d="M9 21v-6h6v6" />
        <path d="M4 21h16" />
      </svg>
    );
  if (id === 'stay')
    return (
      <svg {...p}>
        <path d="M3 18v-6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v6" />
        <path d="M3 18h18M3 21v-3M21 21v-3" />
        <path d="M7 9V6h10v3" />
      </svg>
    );
  return (
    <svg {...p}>
      <path d="M3 21V10l7-5 7 5v11" />
      <path d="M3 21h18" />
      <path d="M17 21v-7h4v7" />
      <circle cx="10" cy="14" r="2" />
    </svg>
  );
}

function ComingSoon({ small = false }: { small?: boolean }) {
  return (
    <Badge className={`hub-soon rounded-full border-transparent bg-brand-red font-bold text-white shadow-none hover:bg-brand-red ${small ? 'px-2 py-[3px] text-[11px]' : 'px-3 py-1.5 text-[13px]'}`}>
      Coming soon
    </Badge>
  );
}

export function HubDoors({ doors }: { doors: HubDoor[] }) {
  return (
    <div className="hub-doors" style={{ '--hub-grow': HUB_HOVER_GROW } as CSSProperties}>
      {doors.map((d) => (
        <div key={d.id} className="hub-door" data-door={d.id}>
          <div className="hub-door-ph" aria-hidden>
            <HubPhoto id={d.id} className="object-cover" />
          </div>
          <div className="hub-door-shade" aria-hidden />
          <div className="hub-door-blend" aria-hidden />

          <div className="hub-door-body">
            <div className="hub-door-badges">
              {d.soon ? (
                <ComingSoon />
              ) : d.chip ? (
                <Badge className="hub-chip rounded-full border border-white/30 bg-white/[.16] px-3 py-1.5 text-[13px] font-semibold text-white shadow-none hover:bg-white/[.16]">
                  {d.chip}
                </Badge>
              ) : null}
            </div>

            <div className="hub-door-titlerow">
              <div className="flex items-center gap-2">
                <h2 className="hub-door-title">{d.title}</h2>
                {d.soon ? (
                  <div className="hub-phone-only">
                    <ComingSoon small />
                  </div>
                ) : null}
              </div>
              <span className="hub-phone-only">
                <Arrow size={40} />
              </span>
            </div>

            <p className="hub-door-line">{d.line}</p>
            <p className="hub-door-line-short">{d.lineShort}</p>

            <Card className="hub-snap" aria-hidden>
              <span className="hub-snap-icon">
                <Icon id={d.id} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <strong className="truncate text-[15px]">{d.sample.name}</strong>
                <span className="truncate text-[13px] text-[#5F6673]">{d.sample.place}</span>
                <span className="text-[15px] font-bold text-brand-blue">{d.sample.price}</span>
              </span>
              <span className="hub-snap-tags">
                {d.sample.tags.map((t) => (
                  <span key={t} className="whitespace-nowrap rounded-full bg-[#F4F4F4] px-[9px] py-1 text-xs font-semibold text-[#1E1E1E]">
                    {t}
                  </span>
                ))}
              </span>
            </Card>

            <span className="hub-pill" aria-hidden>
              <span className="grid h-[22px] w-[22px] flex-none place-items-center rounded-full bg-[#EAF3FE] text-brand-blue">
                <Icon id={d.id} size={12} />
              </span>
              <span className="min-w-0 truncate">{d.sample.name}</span>
              <span className="flex-none font-bold text-brand-blue">{d.sample.priceShort}</span>
            </span>

            <span className="hub-cta" aria-hidden>
              {d.cta}
              <Arrow />
            </span>
          </div>
          {/* The whole panel is ONE link: it covers the panel and is named "Rent: Browse rentals" (WCAG 2.5.3 holds
              because the link itself carries no visible text; the panel's text stays readable as normal content). */}
          <Link
            href={d.href}
            aria-label={`${d.title}: ${d.cta}`}
            className="hub-door-link"
            onClick={() => trackEvent('hub_service_chosen', EVENT_SERVICE[d.id])}
          />
        </div>
      ))}
    </div>
  );
}
