'use client';
// frontend/src/app/dashboard/super/finance/collections/page.tsx — W6: every pay-now M-PESA payment and where it went.
// W7h (A-65): Table archetype; M-PESA result codes shown in words.
import RequirePermission from '@/components/super/RequirePermission';
import { CollectionsTable } from '@/components/finance/CollectionsTable';
import { PageHeader } from '@/components/dashboard/blocks';

export default function CollectionsPage() {
  return (
    <RequirePermission anyOf={['VIEW_LEDGER']}>
      <div className="space-y-5">
        <PageHeader title="Collections" description="Guests' M-PESA payments for bookings paid through CribSpot. Money that confirmed a booking is held for the host; money that could not be used goes to suspense and is refunded." />
        <CollectionsTable caption="Collections" />
      </div>
    </RequirePermission>
  );
}
