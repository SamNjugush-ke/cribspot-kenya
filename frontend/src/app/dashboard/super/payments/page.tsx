// frontend/src/app/dashboard/super/payments/page.tsx
"use client";
import { dateTimeLabel } from "@/lib/format";

import { useEffect, useMemo, useState } from "react";
import RequirePermission from "@/components/super/RequirePermission";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminFetch } from "@/lib/adminFetch";
import { Download, RefreshCw, Search, ChevronLeft, ChevronRight } from "lucide-react";
import { notify } from "@/lib/feedback";
import { mpesaWords } from "@/lib/mpesaCodes";
import { DataTable, EmptyState, PageHeader, StatTile, StatusPill, type Column, type Tone } from "@/components/dashboard/blocks";

type Payment = {
  id: string;
  amount: number;
  status: "SUCCESS" | "EXPIRED" | "PENDING";
  method: string | null;
  transactionCode?: string | null;
  /** A-60: M-PESA's answers per attempt (support only). */
  resultCode?: number | null;
  resultDesc?: string | null;
  resultVia?: string | null;
  earlyResultCode?: number | null;
  earlyResultDesc?: string | null;
  stkResponseCode?: string | null;
  stkResponseDesc?: string | null;
  createdAt: string;
  user?: { email: string } | null;
};

/** A-60: what M-PESA answered, one line per answer; W7h: in words, the code kept for support. */
function MpesaAnswer({ p }: { p: Payment }) {
  const lines: string[] = [];
  if (p.resultCode != null || p.resultDesc) lines.push(`Result: ${mpesaWords(p.resultCode, p.resultDesc)} (${p.resultCode ?? "—"})${p.resultVia ? `, from the ${p.resultVia === "CALLBACK" ? "callback" : "status check"}` : ""}`);
  if (p.earlyResultCode != null) lines.push(`Early, not final: ${mpesaWords(p.earlyResultCode, p.earlyResultDesc)} (${p.earlyResultCode})`);
  if (p.stkResponseCode != null || p.stkResponseDesc) lines.push(`Prompt request: ${mpesaWords(p.stkResponseCode, p.stkResponseDesc)} (${p.stkResponseCode ?? "—"})`);
  if (!lines.length) return <span className="text-[#5F6673]">—</span>;
  return <div className="min-w-[220px] space-y-0.5 whitespace-normal text-xs">{lines.map((l) => <div key={l}>{l}</div>)}</div>;
}

function formatKes(n: number) {
  const v = Number(n || 0);
  return `KES ${v.toLocaleString()}`;
}

function toCSV(rows: Record<string, any>[]) {
  const headers = Array.from(
    rows.reduce<Set<string>>((set, r) => {
      Object.keys(r).forEach((k) => set.add(k));
      return set;
    }, new Set<string>())
  );

  const esc = (v: any) => {
    const s = v == null ? "" : String(v);
    const safe = s.replace(/"/g, '""');
    return /[",\n]/.test(safe) ? `"${safe}"` : safe;
  };

  const lines = [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))];
  return lines.join("\n");
}


function downloadText(filename: string, text: string, mime = "text/csv;charset=utf-8") {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function PaymentsPage() {
  return (
    <RequirePermission anyOf={["VIEW_TRANSACTIONS_ALL"]}>
      <PaymentsInner />
    </RequirePermission>
  );
}

function PaymentsInner() {
  const [items, setItems] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);

  // filters
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<string>("ALL");
  const [method, setMethod] = useState<string>("ALL");
  const [from, setFrom] = useState<string>(""); // yyyy-mm-dd
  const [to, setTo] = useState<string>(""); // yyyy-mm-dd

  // sort
  const [sort, setSort] = useState<{ field: keyof Payment; dir: "asc" | "desc" } | null>({
    field: "createdAt",
    dir: "desc",
  });

  // client pagination (always)
  const [page, setPage] = useState(1); // 1-based
  const [pageSize, setPageSize] = useState(25);

  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    try {
      setLoading(true);
      const data = await adminFetch<any>(`/api/payments`);
      const arr: Payment[] = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
      setItems(arr);
    } catch (e: any) {
      console.error(e);
      notify(e?.message || "Failed to load payments");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  // whenever filters/sort/pageSize change, reset to page 1 (keeps UX sane)
  useEffect(() => {
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, status, method, from, to, sort?.field, sort?.dir, pageSize]);

  const methods = useMemo(() => {
    const set = new Set<string>();
    for (const i of items) if (i.method) set.add(i.method);
    return Array.from(set).sort();
  }, [items]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();

    let out = items.filter((p) => {
      const text = `${p.user?.email ?? ""} ${p.method ?? ""} ${p.transactionCode ?? ""} ${p.id}`.toLowerCase();
      const okQ = !needle || text.includes(needle);
      const okStatus = status === "ALL" || p.status === status;
      const okMethod = method === "ALL" || (p.method ?? "") === method;

      const ts = new Date(p.createdAt).getTime();

      // Date inputs are yyyy-mm-dd; interpret as local midnight
      const fromTs = from ? new Date(from).getTime() : null;
      const toTs = to ? new Date(to).getTime() + 86_399_000 : null;

      const okFrom = fromTs == null ? true : ts >= fromTs;
      const okTo = toTs == null ? true : ts <= toTs;

      return okQ && okStatus && okMethod && okFrom && okTo;
    });

    if (sort) {
      out = [...out].sort((a, b) => {
        const aVal = (a as any)[sort.field];
        const bVal = (b as any)[sort.field];

        if (sort.field === "createdAt") {
          const A = new Date(aVal).getTime();
          const B = new Date(bVal).getTime();
          return sort.dir === "asc" ? A - B : B - A;
        }

        if (sort.field === "amount") {
          const A = Number(aVal || 0);
          const B = Number(bVal || 0);
          return sort.dir === "asc" ? A - B : B - A;
        }

        const A = String(aVal ?? "");
        const B = String(bVal ?? "");
        return sort.dir === "asc" ? A.localeCompare(B) : B.localeCompare(A);
      });
    }

    return out;
  }, [items, q, status, method, from, to, sort]);

  const filteredCountClient = filtered.length;

  const totalPages = useMemo(() => {
    return Math.max(1, Math.ceil(filteredCountClient / pageSize));
  }, [filteredCountClient, pageSize]);

  // clamp page if filters reduce total pages
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalPages]);

  const displayed = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  const stats = useMemo(() => {
    // KPI is based on what is currently shown (displayed) — matches your earlier behavior
    const base = displayed;
    const totalAmount = base.reduce((s, p) => s + Number(p.amount || 0), 0);
    const success = base.filter((p) => p.status === "SUCCESS");
    const pending = base.filter((p) => p.status === "PENDING");
    const expired = base.filter((p) => p.status === "EXPIRED");

    return {
      count: base.length,
      total: totalAmount,
      successCount: success.length,
      pendingCount: pending.length,
      expiredCount: expired.length,
      successTotal: success.reduce((s, p) => s + Number(p.amount || 0), 0),
    };
  }, [displayed]);

  const clearFilters = () => {
    setQ("");
    setStatus("ALL");
    setMethod("ALL");
    setFrom("");
    setTo("");
    setPage(1);
  };

  async function exportCurrentView() {
    // export exactly what is on the table right now (paged view)
    setExporting(true);
    try {
      const rows = displayed.map((p) => ({
        createdAt: new Date(p.createdAt).toISOString(),
        userEmail: p.user?.email ?? "",
        method: p.method ?? "",
        status: p.status,
        amount: p.amount,
        transactionCode: p.transactionCode ?? "",
        id: p.id,
      }));

      downloadText(`payments_view_${new Date().toISOString().slice(0, 10)}.csv`, toCSV(rows));
    } catch (e: any) {
      console.error(e);
      notify(e?.message || "Export failed");
    } finally {
      setExporting(false);
    }
  }

  const canPrev = page > 1;
  const canNext = page < totalPages;

  const PAY_WORD: Record<string, string> = { SUCCESS: "Paid", PENDING: "Waiting for M-PESA", EXPIRED: "Expired", FAILED: "Failed" };
  const PAY_TONE: Record<string, Tone> = { SUCCESS: "green", PENDING: "amber", EXPIRED: "grey", FAILED: "red" };
  const cols: Column<Payment>[] = [
    { key: "when", header: "Date", cell: (p) => <span className="whitespace-nowrap">{dateTimeLabel(p.createdAt)}</span> },
    { key: "who", header: "Lister", cell: (p) => p.user?.email ?? "—" },
    { key: "amount", header: "Amount", cell: (p) => <strong className="whitespace-nowrap">{formatKes(p.amount)}</strong> },
    { key: "status", header: "Status", cell: (p) => <StatusPill tone={PAY_TONE[p.status] ?? "grey"}>{PAY_WORD[p.status] ?? p.status}</StatusPill> },
    { key: "method", header: "Method", cell: (p) => p.method ?? "—" },
    { key: "receipt", header: "M-PESA receipt", cell: (p) => <span className="font-mono text-xs">{p.transactionCode ?? "—"}</span> },
    { key: "mpesa", header: "M-PESA answer", cell: (p) => <MpesaAnswer p={p} /> },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="Package payments"
        description="Listers' package purchases: CribSpot revenue. Guest payments for bookings are held for hosts and are not revenue; they are under Finance."
        actions={
          <>
            <Button variant="outline" onClick={exportCurrentView} disabled={exporting || loading}>
              <Download className="mr-2 h-4 w-4" aria-hidden />
              {exporting ? "Exporting…" : "Export (current view)"}
            </Button>
            <Button variant="outline" onClick={load} disabled={loading}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden />
              Refresh
            </Button>
          </>
        }
      />

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Current view">
        <StatTile label="Package revenue (current view)" value={formatKes(stats.total)} hint={`${stats.count.toLocaleString("en-KE")} payments`} />
        <StatTile label="Paid" value={stats.successCount.toLocaleString("en-KE")} hint={formatKes(stats.successTotal)} />
        <StatTile label="Waiting for M-PESA" value={stats.pendingCount.toLocaleString("en-KE")} hint="Not completed yet" />
        <StatTile label="Expired" value={stats.expiredCount.toLocaleString("en-KE")} hint="Timed out or cancelled" />
      </section>

      <DataTable
        caption="Package payments"
        rows={displayed}
        columns={cols}
        rowKey={(p) => p.id}
        loading={loading}
        pageSize={Math.max(pageSize, 100)}
        toolbarStart={
          <div className="flex w-full flex-wrap items-center gap-2">
            <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[10px] bg-[#F4F6F9] px-3">
              <Search className="h-4 w-4 text-[#5F6673]" aria-hidden />
              <span className="sr-only">Search payments</span>
              <Input placeholder="Lister email, receipt, method or id" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0" />
            </label>
            <select aria-label="Filter by payment method" value={method} onChange={(e) => setMethod(e.target.value)} className="h-9 rounded-lg border border-input bg-white px-2 text-sm">
              <option value="ALL">All methods</option>
              {methods.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <Input type="date" aria-label="From date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-auto" />
            <Input type="date" aria-label="To date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-auto" />
            <select
              aria-label="Sort"
              value={sort ? `${String(sort.field)}:${sort.dir}` : "createdAt:desc"}
              onChange={(e) => {
                const [field, dir] = e.target.value.split(":") as [keyof Payment, "asc" | "desc"];
                setSort({ field, dir });
              }}
              className="h-9 rounded-lg border border-input bg-white px-2 text-sm"
            >
              <option value="createdAt:desc">Newest first</option>
              <option value="createdAt:asc">Oldest first</option>
              <option value="amount:desc">Largest amount</option>
              <option value="amount:asc">Smallest amount</option>
            </select>
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              Clear filters
            </Button>
          </div>
        }
        filterLabel="Payment status"
        filters={[
          { value: "ALL", label: "All" },
          { value: "SUCCESS", label: "Paid" },
          { value: "PENDING", label: "Waiting" },
          { value: "EXPIRED", label: "Expired" },
        ]}
        filter={status}
        onFilter={setStatus}
        empty={<EmptyState title="No payments match" />}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Page <b>{page}</b> of <b>{totalPages}</b> · {filteredCountClient.toLocaleString("en-KE")} payments
            </span>
            <span className="flex items-center gap-2">
              <label htmlFor="pay-rows">Rows</label>
              <select id="pay-rows" value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="h-8 rounded-md border border-input bg-white px-2 text-sm">
                {[10, 25, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <Button size="sm" variant="outline" disabled={!canPrev} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                <ChevronLeft className="mr-1 h-4 w-4" aria-hidden /> Previous
              </Button>
              <Button size="sm" variant="outline" disabled={!canNext} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                Next <ChevronRight className="ml-1 h-4 w-4" aria-hidden />
              </Button>
            </span>
          </div>
        }
      />
    </section>
  );
}
