'use client';
// frontend/src/app/dashboard/super/finance/ledger/page.tsx — W6 (spec §4): the chart of accounts with balances, with
// drill-down to per-host / per-booking sub-accounts and their entries. Read-only: entries are never changed.
import { useEffect, useState } from 'react';
import RequirePermission from '@/components/super/RequirePermission';
import { apiGet } from '@/lib/api';
import { dateTimeLabel, kes } from '@/lib/format';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { downloadAuthed } from '@/lib/download';
import { notify } from '@/lib/feedback';
import { DataTable, EmptyState, PageHeader, StatusPill, type Column } from '@/components/dashboard/blocks';

type Account = { code: string; name: string; normal: 'DEBIT' | 'CREDIT'; scope: string; balanceKes: number; accounts: number };
type Sub = { key: string; name: string; balanceKes: number; host: { id: string; name: string } | null; reservation: { id: string; code: string } | null };
type Entry = { id: string; at: string; account: string; debitKes: number; creditKes: number; kind: string; memo: string | null };
const GROUP = (code: string) => (code < '2000' ? 'Cash and receivables' : code < '4000' ? 'Owed to hosts and guests (guest funds)' : code < '5000' ? 'CribSpot revenue' : 'CribSpot expenses');

const WHOSE: Record<string, string> = {
  '1000': 'Hosts, guests and CribSpot',
  '1100': 'Hosts and guests',
  '1200': 'CribSpot',
  '1300': 'Owed to CribSpot by hosts',
  '2000': 'Hosts',
  '2100': 'Hosts',
  '2200': 'Hosts',
  '2300': 'Guests',
  '2400': 'Guests',
  '2500': 'Not yet CribSpot',
  '4000': 'CribSpot',
  '4100': 'CribSpot',
  '5000': 'CribSpot (cost)',
};
const whose = (code: string) => WHOSE[code] ?? GROUP(code);

export default function LedgerPage() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [balanced, setBalanced] = useState<boolean | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [subs, setSubs] = useState<Sub[]>([]);
  const [key, setKey] = useState<string | null>(null);
  const [entries, setEntries] = useState<{ total: number; entries: Entry[] } | null>(null);
  useEffect(() => {
    apiGet<Account[]>('/admin/finance/ledger/accounts').then((r) => setAccounts(r.ok && r.data ? r.data : []));
    apiGet<{ balanced: boolean }>('/admin/finance/summary').then((r) => setBalanced(r.ok && r.data ? r.data.balanced : null));
  }, []);
  const openCode = (c: string) => {
    setCode(c);
    setKey(c);
    setSubs([]);
    if (c !== '1000') apiGet<Sub[]>(`/admin/finance/ledger/accounts/${c}/sub-accounts`).then((r) => setSubs(r.ok && r.data ? r.data : []));
    apiGet<{ total: number; entries: Entry[] }>(`/admin/finance/ledger/entries/${c}`).then((r) => setEntries(r.ok && r.data ? r.data : null));
  };
  const openKey = (k: string) => {
    setKey(k);
    apiGet<{ total: number; entries: Entry[] }>(`/admin/finance/ledger/entries/${encodeURIComponent(k)}`).then((r) => setEntries(r.ok && r.data ? r.data : null));
  };
  const accCols: Column<Account>[] = [
    { key: 'code', header: 'Code', cell: (a) => <span className="font-mono">{a.code}</span> },
    { key: 'name', header: 'Account', cell: (a) => <span className={code === a.code ? 'font-bold' : ''}>{a.name}</span> },
    { key: 'whose', header: 'Whose money', cell: (a) => <StatusPill tone={/CribSpot$|CribSpot \(/.test(whose(a.code)) ? 'blue' : 'grey'}>{whose(a.code)}</StatusPill> },
    { key: 'bal', header: 'Balance', className: 'text-right', cell: (a) => <strong className="whitespace-nowrap">{kes(a.balanceKes)}</strong> },
    {
      key: 'open',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (a) => (
        <Button size="sm" variant={code === a.code ? 'default' : 'outline'} onClick={() => openCode(a.code)}>
          Open {a.code}
        </Button>
      ),
    },
  ];
  const subCols: Column<Sub>[] = [
    { key: 'who', header: subs[0]?.host ? 'Host' : 'Booking', cell: (s) => s.host?.name ?? s.reservation?.code ?? s.key },
    { key: 'bal', header: 'Balance', className: 'text-right', cell: (s) => <strong>{kes(s.balanceKes)}</strong> },
    {
      key: 'act',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (s) => (
        <Button size="sm" variant="outline" onClick={() => openKey(s.key)} aria-label={`Entries for ${s.host?.name ?? s.reservation?.code ?? s.key}`}>
          Entries
        </Button>
      ),
    },
  ];
  const entryCols: Column<Entry>[] = [
    { key: 'at', header: 'When', cell: (e) => <span className="whitespace-nowrap">{dateTimeLabel(e.at)}</span> },
    { key: 'kind', header: 'Event', cell: (e) => { const w = e.kind.replace(/_/g, ' ').toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); } },
    { key: 'acc', header: 'Account', cell: (e) => <span className="font-mono text-xs">{e.account}</span> },
    { key: 'dr', header: 'Debit', className: 'text-right', cell: (e) => (e.debitKes ? kes(e.debitKes) : '') },
    { key: 'cr', header: 'Credit', className: 'text-right', cell: (e) => (e.creditKes ? kes(e.creditKes) : '') },
    { key: 'memo', header: 'Note', cell: (e) => <span className="text-[#5F6673]">{e.memo ?? ''}</span> },
  ];
  return (
    <RequirePermission anyOf={['VIEW_LEDGER']}>
      <div className="space-y-5">
        <PageHeader
          title="Ledger"
          description="Every shilling, by whose money it is. Every movement is recorded twice (double entry) and never changed."
          actions={
            <>
              <Button variant="outline" asChild>
                <Link href="/dashboard/super/finance/reconciliation">Daily reconciliation</Link>
              </Button>
              <Button variant="outline" onClick={async () => !(await downloadAuthed('/admin/finance/export/ledger.csv', 'cribspot-ledger.csv')) && notify('The export could not be downloaded.', 'error')}>
                Export CSV
              </Button>
            </>
          }
        />
        {balanced === true ? (
          <p className="rounded-xl bg-[#E8F6EE] p-3 text-sm text-[#1D6B3E]">The ledger balances: guest funds held (1100) equal everything owed to hosts and guests (2000–2500). A nightly check alerts you if not.</p>
        ) : balanced === false ? (
          <p className="rounded-xl bg-[#FDECEC] p-3 text-sm text-[#B3261E]" role="alert">
            The ledger does not balance: guest funds held (1100) differ from what is owed to hosts and guests (2000–2500).
          </p>
        ) : null}
        <section aria-labelledby="coa" className="space-y-3">
          <h2 id="coa" className="text-base font-bold text-[#00214F]">
            Chart of accounts
          </h2>
          <div data-testid="chart-of-accounts">
            <DataTable caption="Chart of accounts" rows={accounts ?? []} columns={accCols} rowKey={(a) => a.code} loading={!accounts} pageSize={50} empty={<EmptyState title="No accounts yet" />} />
          </div>
        </section>
        {code && subs.length ? (
          <section aria-labelledby="subs" className="space-y-3">
            <h2 id="subs" className="text-base font-bold text-[#00214F]">
              {code}: by {subs[0].host ? 'host' : 'booking'}
            </h2>
            <DataTable caption={`${code} by ${subs[0].host ? 'host' : 'booking'}`} rows={subs} columns={subCols} rowKey={(s) => s.key} searchText={(s) => `${s.host?.name ?? ''} ${s.reservation?.code ?? ''}`} searchLabel="Search host or booking" />
          </section>
        ) : null}
        {key && entries ? (
          <section aria-labelledby="entries" className="space-y-3">
            <h2 id="entries" className="text-base font-bold text-[#00214F]">
              Entries: {key} ({entries.total})
            </h2>
            <DataTable caption={`Entries for ${key}`} rows={entries.entries} columns={entryCols} rowKey={(e) => e.id} empty={<EmptyState title="No entries yet" />} />
          </section>
        ) : null}
      </div>
    </RequirePermission>
  );
}
