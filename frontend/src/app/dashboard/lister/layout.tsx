// Lister / host workspace frame: the phone banner (CF-3) and the host status banner (§17.5) above every page.
import type { ReactNode } from 'react';
import { HostStatusBanner } from '@/components/host/HostStatusBanner';
import { PhoneRequiredBanner } from '@/components/host/PhoneRequiredBanner';

export default function ListerLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PhoneRequiredBanner />
      <HostStatusBanner />
      {children}
    </>
  );
}
