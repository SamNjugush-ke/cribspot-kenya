'use client';
// frontend/src/app/dashboard/super/finance/refunds/page.tsx — W6 (A-55, spec §3): the refund queue page.
// W7h (A-65): Table archetype; the review before recording a refund is unchanged.
import RequirePermission from '@/components/super/RequirePermission';
import { RefundQueue } from '@/components/finance/RefundQueue';
import { PageHeader } from '@/components/dashboard/blocks';

export default function RefundQueuePage() {
  return (
    <RequirePermission anyOf={['PROCESS_REFUNDS']}>
      <div className="space-y-5">
        <PageHeader title="Refund queue" description="Refunds CribSpot owes guests from money it holds for bookings: cancellations, dispute decisions and payments that could not be used (late, duplicate or the wrong amount). Send each one, then record it here." />
        <RefundQueue />
      </div>
    </RequirePermission>
  );
}
