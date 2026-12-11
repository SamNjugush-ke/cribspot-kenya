'use client';
// frontend/src/components/landing/ListingTile.tsx — W7d (A-64): a landing-page listing card. ONE link (the title's
// link covers the card) plus the save heart: rental favourites or saved stays (W7f) when signed in, Log in when
// signed out.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Heart } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useFavorites } from '@/lib/favorites';
import { loginTo } from '@/lib/routes';
import { resolveUploadUrl } from '@/lib/apiOrigin';
import { kes } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { LandingCard } from '@/lib/landing';
import { StayHeart } from '@/components/stays/StayHeart';

function SaveHeart({ card }: { card: LandingCard }) {
  const router = useRouter();
  const { ids, toggle } = useFavorites();
  const saved = ids.has(card.id);
  return (
    <button
      type="button"
      onClick={async () => {
        if (!(await toggle(card.id))) router.push(loginTo(card.href));
      }}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${card.title} from saved` : `Save ${card.title}`}
      className="lp-focus absolute right-2.5 top-2.5 z-10 grid h-9 w-9 place-items-center rounded-full bg-white/[.92] shadow-sm hover:bg-white"
    >
      <Heart className={cn('h-[18px] w-[18px]', saved ? 'fill-brand-red text-brand-red' : 'text-[#1E1E1E]')} aria-hidden />
    </button>
  );
}

export function ListingTile({ card, kind, priority = false }: { card: LandingCard; kind: 'rental' | 'stay'; priority?: boolean }) {
  const photo = card.photo ? resolveUploadUrl(card.photo) : null;
  return (
    <article className="lp-card group relative flex h-full flex-col gap-3">
      <div className={cn('relative overflow-hidden rounded-[18px] bg-[#EAF3FE]', kind === 'stay' ? 'aspect-square' : 'aspect-[4/3]')}>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- listing photos from the API origin, as on the search cards
          <img src={photo} alt="" loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : 'auto'} className="lp-zoom absolute inset-0 h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 grid place-items-center text-sm text-[#4A5160]">No photo yet</span>
        )}
        {card.badge ? (
          <Badge className="absolute left-3 top-3 rounded-full border-transparent bg-white px-2.5 py-[5px] text-xs font-bold text-[#00214F] shadow-none hover:bg-white">{card.badge}</Badge>
        ) : null}
        {kind === 'rental' ? <SaveHeart card={card} /> : <StayHeart stayId={card.id} title={card.title} back={card.href} className="absolute right-2.5 top-2.5" />}
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="line-clamp-2 text-base font-bold leading-snug">
          <Link href={card.href} className="lp-cover-link">
            {card.title}
          </Link>
        </h3>
        {card.place ? <span className="text-sm text-[#5F6673]">{card.place}</span> : null}
        {card.meta ? <span className="text-[13px] text-[#4A5160]">{card.meta}</span> : null}
        {kind === 'rental' ? (
          <span className="mt-0.5 text-base font-extrabold text-brand-blue">
            {kes(card.priceKes)}
            <span className="text-sm font-medium text-[#5F6673]"> a month</span>
          </span>
        ) : (
          <>
            <span className="mt-0.5 text-base font-extrabold text-[#1E1E1E]">
              {kes(card.priceKes)}
              <span className="text-sm font-medium text-[#5F6673]"> a night</span>
            </span>
            {card.totalKes !== null ? <span className="text-[13px] font-semibold text-brand-blue">{kes(card.totalKes)} for 2 nights</span> : null}
          </>
        )}
      </div>
    </article>
  );
}
