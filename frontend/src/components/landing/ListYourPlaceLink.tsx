'use client';
// frontend/src/components/landing/ListYourPlaceLink.tsx — W7d (A-64): the owner/host call to action. A signed-in
// lister goes straight to adding a rental or a stay in their workspace; everyone else to the list-your-property
// page (packages and sign-up), as the header's button does.
import Link from 'next/link';
import { ROUTES } from '@/lib/routes';
import { useSessionUser } from '@/lib/session';

export function listHrefFor(role: string | undefined | null, service: 'rentals' | 'stays') {
  if (String(role || '').toUpperCase() !== 'LISTER') return ROUTES.listYourSpace;
  return service === 'stays' ? '/dashboard/lister/stays/new' : '/dashboard/lister/list';
}

export function ListYourPlaceLink({ service, className }: { service: 'rentals' | 'stays'; className?: string }) {
  const user = useSessionUser();
  return (
    <Link href={listHrefFor(user?.role, service)} className={className}>
      {service === 'stays' ? 'Host your place' : 'List your property'}
    </Link>
  );
}
