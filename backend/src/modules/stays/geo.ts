// backend/src/modules/stays/geo.ts — public approximate location and map-link parsing (A-49, §17.2).
import crypto from "crypto";

const M_PER_DEG_LAT = 111_320;

/**
 * The public point: the exact point moved 300–500 m in a direction derived from the listing id.
 * Deterministic (the same listing always gets the same offset) and never the exact point.
 */
export function approximatePoint(listingId: string, lat: number, lng: number): { lat: number; lng: number } {
  const h = crypto.createHash("sha256").update(`stay-approx:${listingId}`).digest();
  const bearing = (h.readUInt16BE(0) / 65536) * 2 * Math.PI;
  const distance = 300 + (h.readUInt16BE(2) % 201); // metres, 300–500
  const dLat = (distance * Math.cos(bearing)) / M_PER_DEG_LAT;
  const dLng = (distance * Math.sin(bearing)) / (M_PER_DEG_LAT * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return { lat: round(lat + dLat), lng: round(lng + dLng) };
}

/** Distance in metres between two points (haversine). */
export function distanceMetres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

const valid = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/**
 * Coordinates from a pasted map link when present: `@lat,lng`, `q=lat,lng`, `ll=lat,lng`,
 * `!3d<lat>!4d<lng>`. Returns null when the link carries none (the raw link is then kept).
 */
export function parseMapLink(link: string): { lat: number; lng: number } | null {
  let text = link;
  try {
    text = decodeURIComponent(link);
  } catch {
    /* keep the raw text */
  }
  const num = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const patterns = [
    new RegExp(`!3d${num}!4d${num}`),
    new RegExp(`@${num},\\s*${num}`),
    new RegExp(`[?&](?:q|query|ll|destination)=${num},\\s*${num}`),
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (valid(lat, lng)) return { lat, lng };
    }
  }
  return null;
}
