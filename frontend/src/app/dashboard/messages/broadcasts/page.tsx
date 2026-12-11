"use client";
import { dateTimeLabel } from '@/lib/format';

import { useEffect, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import RequirePermission from "@/components/super/RequirePermission";
import { sendBroadcast, searchUsers, listBroadcastHistory } from "@/components/messages/adminBroadcastApi";
import { Label } from "@/components/ui/label";
import { DataTable, EmptyState, FilterTabs, FormSection, KeyValue, PageHeader, SideSticky, type Column } from "@/components/dashboard/blocks";
import { roleName } from "@/lib/routes";

type Role = "SUPER_ADMIN" | "ADMIN" | "LISTER" | "RENTER" | "AGENT" | "EDITOR";
const ROLES: Role[] = ["SUPER_ADMIN", "ADMIN", "LISTER", "RENTER", "AGENT", "EDITOR"];

type PickedUser = { id: string; email: string; name?: string | null; role?: string };

type AudienceMode = "ROLES" | "USERS";

function fmt(iso?: string) {
  if (!iso) return "";
  try {
    return dateTimeLabel(iso);
  } catch {
    return iso;
  }
}

export default function BroadcastsPage() {
  return (
    <RequirePermission anyOf={["SEND_ANNOUNCEMENTS"]}>
      <BroadcastsInner />
    </RequirePermission>
  );
}

function BroadcastsInner() {
  const [subject, setSubject] = useState("");
  const [content, setContent] = useState("");

  // channels
  const [inApp, setInApp] = useState(true);
  const [email, setEmail] = useState(false);

  // audience
  const [mode, setMode] = useState<AudienceMode>("ROLES");
  const [rolePick, setRolePick] = useState<Partial<Record<Role, boolean>>>({
    LISTER: true,
    RENTER: true,
  });
  const [onlySubscribed, setOnlySubscribed] = useState(false);

  // user picker
  const [userQuery, setUserQuery] = useState("");
  const [userResults, setUserResults] = useState<PickedUser[]>([]);
  const [picked, setPicked] = useState<PickedUser[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // history
  const [history, setHistory] = useState<any[]>([]);
  const [histBusy, setHistBusy] = useState(false);

  const selectedRoles: Role[] = useMemo(() => {
    return Object.entries(rolePick)
      .filter(([, v]) => !!v)
      .map(([k]) => k as Role);
  }, [rolePick]);

  const canSend =
    content.trim().length > 0 &&
    (inApp || email) &&
    ((mode === "ROLES" && selectedRoles.length > 0) || (mode === "USERS" && picked.length > 0));

  const doSearch = async () => {
    const q = userQuery.trim();
    if (!q) return setUserResults([]);
    try {
      setSearchBusy(true);
      const res = await searchUsers(q);
      setUserResults(Array.isArray((res as any)?.items) ? (res as any).items : []);
    } catch (e: any) {
      setUserResults([]);
      setMsg(e?.message || "User search failed");
    } finally {
      setSearchBusy(false);
    }
  };

  const addUser = (u: PickedUser) => {
    setPicked((arr) => (arr.some((x) => x.id === u.id) ? arr : [...arr, u]));
  };

  const removeUser = (id: string) => setPicked((arr) => arr.filter((x) => x.id !== id));

  const loadHistory = async () => {
    try {
      setHistBusy(true);
      const res = await listBroadcastHistory();
      setHistory(Array.isArray((res as any)?.items) ? (res as any).items : []);
    } catch {
      setHistory([]);
    } finally {
      setHistBusy(false);
    }
  };

  useEffect(() => {
    loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = async () => {
    setMsg(null);
    if (!canSend) return;

    try {
      setBusy(true);

      const audience =
        mode === "ROLES"
          ? ({ roles: selectedRoles, onlySubscribed } as any)
          : ({ userIds: picked.map((u) => u.id), onlySubscribed } as any);

      const res = await sendBroadcast({
        subject: subject.trim() || undefined,
        content: content.trim(),
        channels: { inApp, email },
        audience,
      } as any);

      setMsg(
        `Sent. People reached: ${(res as any)?.audienceCount ?? "?"}. In-app: ${(res as any)?.inApp?.recipients ?? 0}, Email: ${
          (res as any)?.email?.sent ?? 0
        }`
      );

      setContent("");
      setSubject("");
      await loadHistory();
    } catch (e: any) {
      setMsg(`Not sent: ${e?.message || "Failed to send"}`);
    } finally {
      setBusy(false);
    }
  };

  const histCols: Column<any>[] = [
    { key: "when", header: "Sent", cell: (h) => <span className="whitespace-nowrap">{fmt(h.createdAt)}</span> },
    {
      key: "msg",
      header: "Announcement",
      cell: (h) => (
        <span className="block min-w-[220px] max-w-[460px] whitespace-normal">
          <strong>{h.metadata?.subject || "Announcement"}</strong>
          <span className="block line-clamp-2 text-sm text-[#5F6673]">{h.metadata?.contentPreview || ""}</span>
        </span>
      ),
    },
    { key: "by", header: "By", cell: (h) => <span className="whitespace-nowrap">{h.actor?.email || "admin"}</span> },
    { key: "inapp", header: "In-app", className: "text-right", cell: (h) => String(h.metadata?.inApp?.recipients ?? 0) },
    { key: "email", header: "Email", className: "text-right", cell: (h) => String(h.metadata?.email?.sent ?? 0) },
    { key: "total", header: "People", className: "text-right", cell: (h) => String(h.metadata?.audienceCount ?? "?") },
  ];
  const sent = msg?.startsWith("Sent");

  return (
    <div className="space-y-5">
      <PageHeader title="Broadcasts" description="Send announcements as in-app notifications, email, or both — to whole roles or to people you pick." />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <FormSection id="bc-message" title="Message">
            <div>
              <Label htmlFor="bc-subject">Subject (optional)</Label>
              <Input id="bc-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. New BnB Stays in Mombasa" />
            </div>
            <div>
              <Label htmlFor="bc-content">Message</Label>
              <Textarea id="bc-content" rows={8} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Write the announcement…" />
            </div>
          </FormSection>

          <FormSection id="bc-channels" title="Channels">
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={inApp} onChange={(e) => setInApp(e.target.checked)} className="h-4 w-4 accent-[#004AAD]" />
                In-app notification
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} className="h-4 w-4 accent-[#004AAD]" />
                Email
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={onlySubscribed} onChange={(e) => setOnlySubscribed(e.target.checked)} className="h-4 w-4 accent-[#004AAD]" />
                Only subscribed users
              </label>
            </div>
            {!inApp && !email && <p className="text-xs text-[#B3261E]">Pick at least one channel.</p>}
          </FormSection>

          <FormSection id="bc-audience" title="Audience">
            <FilterTabs
              label="Choose the audience"
              options={[
                { value: "ROLES", label: "By role" },
                { value: "USERS", label: "Pick people" },
              ]}
              value={mode}
              onChange={(v) => setMode(v as AudienceMode)}
            />
            {mode === "ROLES" ? (
              <fieldset className="space-y-2">
                <legend className="text-sm text-[#5F6673]">Select one or more roles:</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {ROLES.map((r) => (
                    <label key={r} className={`flex items-center gap-2 rounded-xl border p-2.5 text-sm ${rolePick[r] ? "border-[#004AAD] bg-[#EAF3FE]" : "border-[#E8EBF0]"}`}>
                      <input type="checkbox" checked={!!rolePick[r]} onChange={(e) => setRolePick((m) => ({ ...m, [r]: e.target.checked }))} className="h-4 w-4 accent-[#004AAD]" />
                      {roleName(r)}
                    </label>
                  ))}
                </div>
                {!selectedRoles.length && <p className="text-xs text-[#B3261E]">Pick at least one role.</p>}
              </fieldset>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-[#5F6673]">Search and add people (emails are sent as BCC):</p>
                <div className="flex gap-2">
                  <label htmlFor="bc-user-q" className="sr-only">
                    Search by email or name
                  </label>
                  <Input
                    id="bc-user-q"
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                    placeholder="Search by email or name…"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        doSearch();
                      }
                    }}
                  />
                  <Button variant="outline" onClick={doSearch} disabled={searchBusy}>
                    {searchBusy ? "Searching…" : "Search"}
                  </Button>
                </div>
                {!!picked.length && (
                  <ul className="flex flex-wrap gap-2" aria-label="People picked">
                    {picked.map((u) => (
                      <li key={u.id} className="flex items-center gap-1 rounded-full bg-[#EAF3FE] px-3 py-1 text-xs text-[#00214F]">
                        {u.email}
                        <button className="ml-1 rounded-full px-1 text-[#5F6673] hover:text-[#1E1E1E]" onClick={() => removeUser(u.id)} type="button" aria-label={`Remove ${u.email}`}>
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="overflow-hidden rounded-xl border border-[#E8EBF0]">
                  {!userResults.length ? (
                    <p className="p-3 text-sm text-[#5F6673]">No results.</p>
                  ) : (
                    <ul className="divide-y divide-[#E8EBF0]">
                      {userResults.map((u) => (
                        <li key={u.id} className="flex items-center justify-between gap-2 p-3">
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">{u.email}</span>
                            <span className="block truncate text-xs text-[#5F6673]">
                              {u.name || "—"} · {u.role ? roleName(u.role) : "—"}
                            </span>
                          </span>
                          <Button size="sm" variant="outline" onClick={() => addUser(u)} aria-label={`Add ${u.email}`}>
                            Add
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {!picked.length && <p className="text-xs text-[#B3261E]">Pick at least one person.</p>}
              </div>
            )}
          </FormSection>
        </div>

        <SideSticky>
          <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-labelledby="bc-send">
            <h2 id="bc-send" className="text-base font-bold text-[#00214F]">
              Ready to send?
            </h2>
            <KeyValue
              className="mt-3"
              rows={[
                ["Channels", [inApp ? "In-app" : null, email ? "Email" : null].filter(Boolean).join(" and ") || "None"],
                ["Audience", mode === "ROLES" ? selectedRoles.map((r) => roleName(r)).join(", ") || "None" : `${picked.length} picked`],
                ["Only subscribed", onlySubscribed ? "Yes" : "No"],
              ]}
            />
            <Button disabled={busy || !canSend} onClick={send} className="mt-4 w-full">
              {busy ? "Sending…" : "Send broadcast"}
            </Button>
            {!canSend && !busy ? <p className="mt-2 text-xs text-[#5F6673]">Write a message, pick a channel and an audience to send.</p> : null}
            <div aria-live="polite">
              {msg ? <p className={`mt-3 rounded-xl p-3 text-sm ${sent ? "bg-[#E8F6EE] text-[#1D6B3E]" : "bg-[#FDECEC] text-[#B3261E]"}`}>{msg}</p> : null}
            </div>
          </section>
        </SideSticky>
      </div>

      <DataTable
        caption="Past broadcasts"
        rows={history}
        columns={histCols}
        rowKey={(h) => String(h.id)}
        loading={histBusy}
        toolbarStart={
          <div className="flex w-full items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#00214F]">Past broadcasts</h2>
            <Button variant="outline" size="sm" onClick={loadHistory} disabled={histBusy}>
              {histBusy ? "Refreshing…" : "Refresh"}
            </Button>
          </div>
        }
        empty={<EmptyState title="No broadcasts yet" />}
      />
    </div>
  );
}