'use client';
// frontend/src/components/stays/StayMap.tsx — map wrapper: Leaflet needs the browser, so it is loaded on the
// client only. Without coordinates nothing is drawn (the text location is shown instead). W5 CF-4: full width of
// its column, height from the aspect ratio (4/3 phones, 16/9 tablets, 360–420 px desktop), capped to the screen
// (globals.css .stay-map).

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';

const Inner = dynamic(() => import('./StayMapInner'), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-secondary" aria-hidden />,
});

/** W7-2 (T-121): true once the element is within ~one screen of the viewport; Leaflet (and its tiles) load only then. */
function useNearViewport<T extends Element>() {
  const ref = useRef<T | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === 'undefined') return setNear(true);
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return [ref, near] as const;
}

export function StayMap({ lat, lng, exact = false, label, caption }: { lat: number | null | undefined; lng: number | null | undefined; exact?: boolean; label: string; caption?: string }) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  return (
    <figure className="w-full max-w-full overflow-hidden rounded-xl border">
      <div ref={ref} className="stay-map w-full" role="region" aria-label={label} data-testid="stay-map">
        {near ? <Inner lat={lat} lng={lng} exact={exact} /> : <div className="h-full w-full bg-secondary" aria-hidden />}
      </div>
      <figcaption className="border-t bg-white px-3 py-2 text-xs text-muted-foreground">
        {caption ?? (exact ? 'Exact location, shared because your booking is confirmed.' : 'Approximate area. The exact address is shared once a booking is confirmed.')}
      </figcaption>
    </figure>
  );
}
