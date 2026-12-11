'use client';

// Renter "Saved" (T-043, R-M21; W7e, A-65: the landing listing cards in a grid): the listings the renter saved,
// from GET /api/favorites/me. The heart and "Remove" both remove a listing.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Guard from '@/components/auth/Guard';
import { Button } from '@/components/ui/button';
import { apiDelete, apiGet } from '@/lib/api';
import { EmptyState, PageHeader, SectionSkeleton, StatusPill } from '@/components/dashboard/blocks';
import { LandingGrid } from '@/components/landing/LandingGrid';
import { ListingTile } from '@/components/landing/ListingTile';
import type { LandingCard } from '@/lib/landing';
import { STAY_TYPE_LABEL, type StayType } from '@/lib/stays';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

type Saved = {
  favoriteId: string;
  propertyId: string;
  title: string;
  location: string;
  status: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED';
  coverImage: string | null;
  minRent: number | null;
};
type Page = { items: Saved[]; pagination: { page: number; totalPages: number; total: number } };

function SavedRentals() {
  const [data, setData] = useState<Page | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiGet<Page>(`/favorites/me?page=${page}&perPage=12`);
    if (res.ok && res.data) {
      setData(res.data);
      setError(null);
    } else setError('Your saved listings could not be loaded. Please try again.');
  }, [page]);

  useEffect(() => {
    load();
  }, [load]);

  async function remove(propertyId: string) {
    setRemoving(propertyId);
    const res = await apiDelete(`/favorites/${propertyId}`);
    setRemoving(null);
    if (!res.ok) return setError('That listing could not be removed. Please try again.');
    await load();
  }

  return (
    <>
      {error && (
        <p role="alert" className="mb-3 text-sm text-red-700">
          {error}
        </p>
      )}
      {data && data.items.length === 0 ? (
        <EmptyState title="You have not saved any listings yet." text="Tap the heart on any rental to keep it here." action={<Button variant="outline" asChild><Link href="/rentals">Browse rentals</Link></Button>} />
      ) : null}
      {!data && !error ? <SectionSkeleton lines={4} /> : null}
      {data && data.items.length ? (
        <LandingGrid count={data.items.length} label="Saved listings">
          {data.items.map((s, i) => {
            const live = s.status === 'PUBLISHED';
            const card: LandingCard = { id: s.propertyId, href: `/rentals/${s.propertyId}`, title: s.title, place: s.location, meta: live ? '' : 'No longer available', photo: s.coverImage, badge: live ? null : 'Not listed', priceKes: s.minRent ?? 0, totalKes: null };
            return (
              <li key={s.favoriteId} className="flex flex-col gap-2">
                {live && s.minRent != null ? (
                  <ListingTile card={card} kind="rental" priority={i < 5} />
                ) : (
                  <div className="flex flex-col gap-1 rounded-[18px] border border-[#E8EBF0] bg-white p-4">
                    <strong>{s.title}</strong>
                    <span className="text-sm text-[#5F6673]">{s.location}</span>
                    <StatusPill tone="grey">No longer available</StatusPill>
                  </div>
                )}
                <Button size="sm" variant="outline" className="self-start" disabled={removing === s.propertyId} onClick={() => remove(s.propertyId)}>
                  {removing === s.propertyId ? 'Removing…' : 'Remove'}
                </Button>
              </li>
            );
          })}
        </LandingGrid>
      ) : null}
      {data && data.pagination.totalPages > 1 && (
        <nav aria-label="Saved listings pages" className="mt-4 flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-sm text-[#4A5160]">
            Page {data.pagination.page} of {data.pagination.totalPages}
          </span>
          <Button size="sm" variant="outline" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </nav>
      )}
    </>
  );
}

type SavedStay = { stayId: string; savedAt: string; stay: { id: string; slug: string; title: string; county: string | null; area: string | null; stayType: string; nightlyPriceKes: number; status: string; coverPhotoUrl: string | null } };

/** W7f (A-66): saved BnB stays (GET /stay-favorites/me), with Remove. */
function SavedStays() {
  const [rows, setRows] = useState<SavedStay[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await apiGet<{ items: SavedStay[] }>('/stay-favorites/me', { params: { perPage: 50 } });
    if (r.ok && r.data) setRows(r.data.items);
    else setError('Your saved stays could not be loaded. Please try again.');
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  async function remove(id: string) {
    setRemoving(id);
    const r = await apiDelete(`/stay-favorites/${id}`);
    setRemoving(null);
    if (!r.ok) return setError('That stay could not be removed. Please try again.');
    await load();
  }
  if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  if (!rows) return <SectionSkeleton lines={4} />;
  if (!rows.length) return <EmptyState title="You have not saved any stays yet." text="Tap the heart on any stay to keep it here." action={<Button variant="outline" asChild><Link href="/stays">Find a stay</Link></Button>} />;
  return (
    <LandingGrid count={rows.length} label="Saved stays">
      {rows.map((f, i) => {
        const live = f.stay.status === 'PUBLISHED';
        const card: LandingCard = { id: f.stay.id, href: `/stays/${f.stay.slug}`, title: f.stay.title, place: [f.stay.area, f.stay.county].filter(Boolean).join(', '), meta: '', photo: f.stay.coverPhotoUrl, badge: STAY_TYPE_LABEL[f.stay.stayType as StayType] ?? null, priceKes: f.stay.nightlyPriceKes, totalKes: null };
        return (
          <li key={f.stayId} className="flex flex-col gap-2">
            {live ? (
              <ListingTile card={card} kind="stay" priority={i < 5} />
            ) : (
              <div className="flex flex-col gap-1 rounded-[18px] border border-[#E8EBF0] bg-white p-4">
                <strong>{f.stay.title}</strong>
                <StatusPill tone="grey">No longer available</StatusPill>
              </div>
            )}
            <Button size="sm" variant="outline" className="self-start" disabled={removing === f.stayId} onClick={() => remove(f.stayId)}>
              {removing === f.stayId ? 'Removing…' : 'Remove'}
            </Button>
          </li>
        );
      })}
    </LandingGrid>
  );
}

export default function RenterSavedPage() {
  const [tab, setTab] = useState('rentals');
  return (
    <Guard allowed={['RENTER']}>
      <PageHeader
        title="Saved"
        description="Rentals and stays you saved. Remove one when you no longer need it."
        tabs={
          <ToggleGroup type="single" value={tab} onValueChange={(v) => v && setTab(v)} aria-label="Saved lists" className="flex justify-start gap-1 self-start rounded-xl bg-[#EEF1F5] p-1">
            <ToggleGroupItem value="rentals" className="dash-focus h-8 rounded-[9px] px-4 text-sm font-semibold data-[state=on]:bg-white data-[state=on]:shadow-sm">Rentals</ToggleGroupItem>
            <ToggleGroupItem value="stays" className="dash-focus h-8 rounded-[9px] px-4 text-sm font-semibold data-[state=on]:bg-white data-[state=on]:shadow-sm">Stays</ToggleGroupItem>
          </ToggleGroup>
        }
      />
      {tab === 'rentals' ? <SavedRentals /> : <SavedStays />}
    </Guard>
  );
}
