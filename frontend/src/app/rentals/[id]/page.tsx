'use client';
// frontend/src/app/rentals/[id]/page.tsx — rental details (W4-B3, spec §6.3). Preserves the gallery, units,
// amenities, location, public lister identity, the masked contact reveal and the working enquiry (ContactCard:
// signed-in → listing-linked conversation, guests → contact form), saving and similar rentals. Metadata and
// JSON-LD come from layout.tsx. /properties/{id} redirects here (D-27).

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bath, BedDouble, ChevronLeft, ChevronRight, Expand, Heart, MapPin, Share2, Star } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { bedroomsText, perMonth, placeLine } from '@/lib/format';
import { useFavorites } from '@/lib/favorites';
import { loginTo } from '@/lib/routes';
import { cn } from '@/lib/utils';
import ContactCard from '@/components/ContactCard';
import { amenityLabel } from '@/lib/constants';
import { RentalCard, type RentalCardItem } from '@/components/rentals/RentalCard';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { track } from '@/lib/track';

type Unit = { id: string; type?: string | null; bedrooms: number; bathrooms: number; rent: number; available?: number | null; count?: number | null };
type Listing = {
  id: string;
  title: string;
  description: string;
  location: string;
  county?: string | null;
  constituency?: string | null;
  ward?: string | null;
  area?: string | null;
  status: string;
  featured?: boolean;
  images: { id: string; url: string }[];
  units: Unit[];
  amenities?: { id: string; amenity?: { name: string } }[];
  lister?: { id: string; name: string; createdAt?: string } | null;
};

export default function RentalDetailPage({ params }: { params: { id: string } }) {
  // W7-5 (T-124): a listing view (consent-gated in track()).
  useEffect(() => track('listing_viewed', 'RENTALS', params.id), [params.id]);
  const router = useRouter();
  const [p, setP] = useState<Listing | null>(null);
  const [similar, setSimilar] = useState<RentalCardItem[]>([]);
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const { ids, toggle } = useFavorites();

  useEffect(() => {
    let stop = false;
    setState('loading');
    apiGet<Listing>(`/properties/${encodeURIComponent(params.id)}`).then((r) => {
      if (stop) return;
      if (r.ok && r.data?.id && r.data.status === 'PUBLISHED') {
        setP(r.data);
        setState('ok');
        apiGet<RentalCardItem[]>(`/properties/${r.data.id}/similar`).then((s) => !stop && setSimilar(Array.isArray(s.data) ? s.data.slice(0, 3) : []));
      } else setState(r.status === 404 || r.ok ? 'missing' : 'error');
    });
    return () => {
      stop = true;
    };
  }, [params.id, attempt]);

  const rents = useMemo(() => (p?.units ?? []).map((u) => u.rent).filter((r) => r > 0), [p]);
  const minRent = rents.length ? Math.min(...rents) : null;
  const available = (p?.units ?? []).reduce((s, u) => s + (u.available ?? 0), 0);
  const first = p?.units?.[0];

  if (state === 'loading') return <DetailSkeleton />;
  if (state !== 'ok' || !p)
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-2xl font-bold">{state === 'missing' ? 'This rental is not available' : 'We could not load this rental'}</h1>
        <p className="mt-2 text-muted-foreground">{state === 'missing' ? 'It may have been let or taken offline by the lister.' : 'Please check your connection and try again.'}</p>
        <div className="mt-6 flex justify-center gap-3">
          {state === 'error' && <Button onClick={() => setAttempt((a) => a + 1)}>Try again</Button>}
          <Button variant="outline" asChild>
            <Link href="/rentals/search">Search rentals</Link>
          </Button>
        </div>
      </div>
    );

  const saved = ids.has(p.id);
  const place = placeLine([p.area, p.constituency, p.county]) || p.location;
  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: p.title, url });
      else {
        await navigator.clipboard.writeText(url);
        notify('Link copied.', 'success');
      }
    } catch {
      /* the visitor closed the share sheet */
    }
  };
  const save = async () => {
    if (!(await toggle(p.id))) router.push(loginTo(`/rentals/${p.id}`));
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-5">
      <nav aria-label="Breadcrumb" className="mb-3 text-sm text-muted-foreground">
        <Link href="/rentals/search" className="hover:text-brand-blue hover:underline">
          Rentals
        </Link>
        {p.county ? (
          <>
            {' / '}
            <Link href={`/rentals/search?county=${encodeURIComponent(p.county)}`} className="hover:text-brand-blue hover:underline">
              {p.county}
            </Link>
          </>
        ) : null}
      </nav>

      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{p.title}</h1>
          <p className="mt-1 flex items-center gap-1.5 text-muted-foreground">
            <MapPin className="h-4 w-4 shrink-0 text-brand-blue" aria-hidden /> {place}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={share}>
            <Share2 className="mr-2 h-4 w-4" aria-hidden /> Share
          </Button>
          <Button variant="outline" onClick={save} aria-pressed={saved}>
            <Heart className={cn('mr-2 h-4 w-4', saved && 'fill-brand-red text-brand-red')} aria-hidden /> {saved ? 'Saved' : 'Save'}
          </Button>
        </div>
      </div>

      <Gallery images={p.images} title={p.title} />

      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-7">
          <section aria-label="Key facts" className="flex flex-wrap gap-2 text-sm">
            {p.featured ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent px-3 py-1 font-medium text-brand-blue">
                <Star className="h-3.5 w-3.5 fill-current" aria-hidden /> Featured
              </span>
            ) : null}
            {first?.type ? <span className="rounded-full bg-secondary px-3 py-1">{first.type}</span> : null}
            {first && bedroomsText(first.type, first.bedrooms) ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1">
                <BedDouble className="h-4 w-4" aria-hidden /> {bedroomsText(first.type, first.bedrooms)}
              </span>
            ) : null}
            {first ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1">
                <Bath className="h-4 w-4" aria-hidden /> {first.bathrooms} bathroom{first.bathrooms === 1 ? '' : 's'}
              </span>
            ) : null}
            <span className="rounded-full bg-secondary px-3 py-1">{available > 0 ? `${available} unit${available === 1 ? '' : 's'} available` : 'Ask about availability'}</span>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold">About this home</h2>
            <p className="whitespace-pre-line leading-relaxed text-foreground/90">{p.description}</p>
          </section>

          {p.units.length > 0 && (
            <section>
              <h2 className="mb-2 text-lg font-semibold">Units and rent</h2>
              <div className="overflow-hidden rounded-xl border">
                <table className="w-full text-sm">
                  <thead className="bg-secondary text-left text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Unit</th>
                      <th className="px-3 py-2 font-medium">Size</th>
                      <th className="hidden px-3 py-2 font-medium sm:table-cell">Available</th>
                      <th className="px-3 py-2 text-right font-medium">Rent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.units.map((u) => (
                      <tr key={u.id} className="border-t">
                        <td className="px-3 py-2">{u.type || 'Unit'}</td>
                        <td className="px-3 py-2">
                          {u.bedrooms} bed · {u.bathrooms} bath
                        </td>
                        <td className="hidden px-3 py-2 sm:table-cell">{u.available ?? '—'}</td>
                        <td className="px-3 py-2 text-right font-medium">{perMonth(u.rent)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {p.amenities && p.amenities.length > 0 && (
            <section>
              <h2 className="mb-2 text-lg font-semibold">Amenities</h2>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {p.amenities.map((a) => (
                  <li key={a.id} className="rounded-lg border px-3 py-2 text-sm">
                    {amenityLabel(a.amenity?.name)}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h2 className="mb-2 text-lg font-semibold">Location</h2>
            <p className="text-foreground/90">{placeLine([p.area, p.location, p.ward, p.constituency, p.county])}</p>
          </section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <div className="rounded-xl border bg-white p-4 shadow-card">
            <p className="text-sm text-muted-foreground">{rents.length > 1 && new Set(rents).size > 1 ? 'Rent from' : 'Rent'}</p>
            <p className="text-2xl font-bold">{minRent != null ? perMonth(minRent) : 'On request'}</p>
            {p.lister ? (
              <p className="mt-2 text-sm text-muted-foreground">
                Listed by <span className="font-medium text-foreground">{p.lister.name}</span>
                {p.lister.createdAt ? ` · on CribSpot since ${new Date(p.lister.createdAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}` : ''}
              </p>
            ) : null}
          </div>
          <ContactCard lister={p.lister ?? undefined} propertyId={p.id} />
        </aside>
      </div>

      {similar.length > 0 && (
        <section className="mt-10">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xl font-semibold">Similar rentals</h2>
            <Link href={p.county ? `/rentals/search?county=${encodeURIComponent(p.county)}` : '/rentals/search'} className="text-sm font-medium text-brand-blue hover:underline">
              See more
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {similar.map((s) => (
              <RentalCard key={s.id} item={s} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Gallery({ images, title }: { images: { id: string; url: string }[]; title: string }) {
  const [i, setI] = useState(0);
  const [full, setFull] = useState(false);
  if (!images.length) return <div className="flex aspect-[16/9] items-center justify-center rounded-xl bg-secondary text-muted-foreground">No photos yet</div>;
  const prev = () => setI((x) => (x === 0 ? images.length - 1 : x - 1));
  const next = () => setI((x) => (x === images.length - 1 ? 0 : x + 1));
  const nav = (dark = false) =>
    images.length > 1 ? (
      <>
        <button type="button" onClick={prev} aria-label="Previous photo" className={cn('absolute left-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full shadow', dark ? 'bg-white/20 text-white' : 'bg-white/90')}>
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </button>
        <button type="button" onClick={next} aria-label="Next photo" className={cn('absolute right-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full shadow', dark ? 'bg-white/20 text-white' : 'bg-white/90')}>
          <ChevronRight className="h-5 w-5" aria-hidden />
        </button>
      </>
    ) : null;
  return (
    <div className="space-y-2">
      <div
        className="relative aspect-[16/10] overflow-hidden rounded-xl bg-secondary md:aspect-[16/8]"
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') prev();
          if (e.key === 'ArrowRight') next();
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- listing photos come from the API origin */}
        <img src={images[i].url} alt={`${title} — photo ${i + 1} of ${images.length}`} className="h-full w-full object-cover" />
        {nav()}
        <button type="button" onClick={() => setFull(true)} className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-lg bg-white/90 px-3 py-1.5 text-sm font-medium shadow">
          <Expand className="h-4 w-4" aria-hidden /> {images.length > 1 ? `All ${images.length} photos` : 'Full screen'}
        </button>
      </div>
      {images.length > 1 && (
        <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Photos">
          {images.map((img, k) => (
            <li key={img.id} className="shrink-0">
            <button type="button" onClick={() => setI(k)} aria-label={`Show photo ${k + 1} of ${images.length}`} aria-current={k === i ? 'true' : undefined} className={cn('h-16 w-24 shrink-0 overflow-hidden rounded-lg border-2', k === i ? 'border-brand-blue' : 'border-transparent')}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.url} alt="" className="h-full w-full object-cover" />
            </button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={full} onOpenChange={setFull}>
        <DialogContent className="max-w-6xl border-0 bg-black p-0">
          <DialogTitle className="sr-only">{title} photos</DialogTitle>
          <div className="relative flex items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={images[i].url} alt={`${title} — photo ${i + 1} of ${images.length}`} className="max-h-[85vh] w-auto max-w-full object-contain" />
            {nav(true)}
          </div>
          <p className="pb-3 text-center text-sm text-white/80">
            {i + 1} / {images.length}
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-5" aria-busy="true">
      <div className="mb-4 h-8 w-2/3 animate-pulse rounded bg-secondary" />
      <div className="aspect-[16/8] animate-pulse rounded-xl bg-secondary" />
      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          <div className="h-4 w-full animate-pulse rounded bg-secondary" />
          <div className="h-4 w-5/6 animate-pulse rounded bg-secondary" />
        </div>
        <div className="h-64 animate-pulse rounded-xl bg-secondary" />
      </div>
    </div>
  );
}
