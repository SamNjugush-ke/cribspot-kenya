'use client';
// frontend/src/components/stays/StayMapInner.tsx — the Leaflet map itself (loaded only in the browser by
// StayMap). OpenStreetMap tiles, no API key (A-49). Approximate mode draws a ~500 m circle around the public
// point and never a pin; exact mode (confirmed guests, host, admin) draws a pin.
//
// W5 CF-4: the map follows its container (ResizeObserver, orientation changes, becoming visible) so it never
// shows grey tiles after a resize; the page scrolls over it — the wheel zooms only after the map is clicked or
// focused (a hint says so), and on touch screens one finger scrolls the page while two fingers pan and zoom.
// The zoom buttons stay.

import 'leaflet/dist/leaflet.css';
import { useEffect, useState } from 'react';
import { Circle, CircleMarker, MapContainer, TileLayer, useMap } from 'react-leaflet';

function Behaviour({ onHint }: { onHint: (show: boolean) => void }) {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const fit = () => map.invalidateSize({ pan: false });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && fit()) : null;
    io?.observe(el);
    window.addEventListener('orientationchange', fit);

    // The wheel scrolls the page until the visitor chooses the map (click or keyboard focus).
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const activate = () => {
      map.scrollWheelZoom.enable();
      onHint(false);
    };
    const deactivate = () => map.scrollWheelZoom.disable();
    const onWheel = () => {
      if (map.scrollWheelZoom.enabled()) return;
      onHint(true);
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => onHint(false), 1500);
    };
    map.on('click', activate);
    el.addEventListener('focus', activate);
    el.addEventListener('mouseleave', deactivate);
    el.addEventListener('blur', deactivate);
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      ro?.disconnect();
      io?.disconnect();
      window.removeEventListener('orientationchange', fit);
      map.off('click', activate);
      el.removeEventListener('focus', activate);
      el.removeEventListener('mouseleave', deactivate);
      el.removeEventListener('blur', deactivate);
      el.removeEventListener('wheel', onWheel);
      clearTimeout(hintTimer);
    };
  }, [map, onHint]);
  return null;
}

export default function StayMapInner({ lat, lng, exact }: { lat: number; lng: number; exact: boolean }) {
  const [hint, setHint] = useState(false);
  // Touch screens: one finger scrolls the page (no one-finger drag); two fingers pan and zoom (touchZoom).
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  return (
    <div className="relative h-full w-full">
      <MapContainer center={[lat, lng]} zoom={exact ? 16 : 14} scrollWheelZoom={false} dragging={!coarse} touchZoom className="h-full w-full" attributionControl>
        <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
        {exact ? (
          <CircleMarker center={[lat, lng]} radius={9} pathOptions={{ color: '#004AAD', fillColor: '#004AAD', fillOpacity: 0.9, weight: 2 }} />
        ) : (
          <Circle center={[lat, lng]} radius={500} pathOptions={{ color: '#004AAD', fillColor: '#3FA9F5', fillOpacity: 0.2, weight: 1.5 }} />
        )}
        <Behaviour onHint={setHint} />
      </MapContainer>
      <p
        className={`pointer-events-none absolute inset-x-0 top-2 z-[500] mx-auto w-fit rounded-full bg-black/75 px-3 py-1 text-xs font-medium text-white transition-opacity motion-reduce:transition-none ${hint ? 'opacity-100' : 'opacity-0'}`}
        aria-hidden={!hint}
        data-testid="map-wheel-hint"
      >
        {coarse ? 'Use two fingers to move the map' : 'Click to zoom with the wheel'}
      </p>
    </div>
  );
}
