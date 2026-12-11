'use client';

// W4-B9 (U-17): the old profile page duplicated each workspace's settings (and showed "Member since
// Invalid Date"). Its address now opens the signed-in user's own settings page.
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { readSessionUser } from '@/lib/session';
import { settingsFor } from '@/lib/routes';

export default function ProfileRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace(settingsFor(readSessionUser()?.role));
  }, [router]);
  return <p className="p-6 text-sm text-muted-foreground">Opening your settings…</p>;
}
