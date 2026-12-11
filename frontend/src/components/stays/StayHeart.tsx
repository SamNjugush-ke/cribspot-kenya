'use client';
// frontend/src/components/stays/StayHeart.tsx — W7f (A-66): save a stay (like the rental heart): signed in, it
// toggles the saved stay; signed out, it leads to Log in and back.
import { useRouter } from 'next/navigation';
import { Heart } from 'lucide-react';
import { useStayFavorites } from '@/lib/stayFavorites';
import { loginTo } from '@/lib/routes';
import { cn } from '@/lib/utils';

export function StayHeart({ stayId, title, back, className }: { stayId: string; title: string; back: string; className?: string }) {
  const router = useRouter();
  const { ids, toggle } = useStayFavorites();
  const saved = ids.has(stayId);
  return (
    <button
      type="button"
      onClick={async () => {
        if (!(await toggle(stayId))) router.push(loginTo(back));
      }}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${title} from saved` : `Save ${title}`}
      className={cn('lp-focus z-10 grid h-9 w-9 place-items-center rounded-full bg-white/[.92] shadow-sm hover:bg-white', className)}
    >
      <Heart className={cn('h-[18px] w-[18px]', saved ? 'fill-brand-red text-brand-red' : 'text-[#1E1E1E]')} aria-hidden />
    </button>
  );
}
