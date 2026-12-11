'use client';
// frontend/src/app/dashboard/super/finance/suspense/page.tsx — W6 (spec §2.6): payments that could not be used —
// late, duplicate, wrong amount or for a booking no longer waiting. They never reach a host; each is refunded.
// W7h (A-65): Table archetype.
import RequirePermission from '@/components/super/RequirePermission';
import { CollectionsTable } from '@/components/finance/CollectionsTable';
import { RefundQueue } from '@/components/finance/RefundQueue';
import { PageHeader } from '@/components/dashboard/blocks';

export default function SuspensePage() {
  return (
    <RequirePermission anyOf={['VIEW_LEDGER', 'PROCESS_REFUNDS']}>
      <div className="space-y-5">
        <PageHeader title="Suspense" description="Guest payments CribSpot could not apply to a booking. They are held apart and refunded to the number they came from." />
        <section className="space-y-3" aria-labelledby="sus-refunds">
          <h2 id="sus-refunds" className="text-base font-bold text-[#00214F]">
            Refunds to send
          </h2>
          <RefundQueue only="SUSPENSE" />
        </section>
        <section className="space-y-3" aria-labelledby="sus-payments">
          <h2 id="sus-payments" className="text-base font-bold text-[#00214F]">
            Payments that went to suspense
          </h2>
          <CollectionsTable query="?disposition=SUSPENSE" caption="Payments that went to suspense" />
        </section>
      </div>
    </RequirePermission>
  );
}
