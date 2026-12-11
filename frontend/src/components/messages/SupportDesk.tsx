"use client";
import { dateTimeLabel } from '@/lib/format';

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Paperclip } from "lucide-react";
import { apiGet } from "@/lib/api";
import { roleName } from "@/lib/routes";
import { useSocket } from "@/contexts/SocketProvider";
import { SupportAPI } from "./api";

import type { SupportTicket, SupportMessage, SupportAttachment, UserLite } from "@/types/messages";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FilterTabs, StatusPill } from "@/components/dashboard/blocks";
import InboxTabs, { Avatar } from "./InboxTabs";
import { useFillHeight } from "./useFillHeight";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

type AnyObj = Record<string, any>;
function isObj(v: unknown): v is AnyObj {
  return typeof v === "object" && v !== null;
}
function unwrap(res: unknown): any {
  if (isObj(res) && "ok" in res && ("data" in res || "json" in res)) {
    if (!(res as AnyObj).ok) return null;
    return (res as AnyObj).data ?? (res as AnyObj).json;
  }
  return res;
}

const MAX_FILES = 2;
const MAX_MB = 5;

function fmtDate(s?: string) {
  if (!s) return "";
  try {
    return dateTimeLabel(s);
  } catch {
    return s;
  }
}

function isUnder5MB(file: File) {
  return file.size <= MAX_MB * 1024 * 1024;
}

function labelForSender(meId: string | null, m: SupportMessage) {
  if (meId && m.senderId === meId) return "You";
  const name = m.sender?.name?.trim();
  const role = m.sender?.role?.replace("_", " ");
  if (name && role) return `${name} | ${role}`;
  if (name) return name;
  // fallback when sender isn’t populated
  return "Support";
}

function renderAttachment(a: SupportAttachment) {
  const url = a.url;
  const name = a.name || "Attachment";
  const mime = a.mime || "";

  const isImage = mime.startsWith("image/") || /\.(png|jpg|jpeg|gif|webp)$/i.test(name);

  if (isImage) {
    return (
      <a
        key={a.id}
        href={url}
        target="_blank"
        className="block rounded-xl border overflow-hidden hover:opacity-95"
        title="Open image"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={name} className="w-full max-h-[280px] object-contain bg-gray-50" />
        <div className="p-2 text-xs text-gray-600 flex items-center justify-between gap-2">
          <span className="truncate">{name}</span>
          <span className="text-brand-blue underline">Open</span>
        </div>
      </a>
    );
  }

  return (
    <a
      key={a.id}
      href={url}
      target="_blank"
      className="block rounded-xl border p-2 text-sm hover:bg-gray-50"
      title="Open/download"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate">{name}</span>
        <span className="text-brand-blue underline text-xs">Download</span>
      </div>
    </a>
  );
}

export default function SupportDesk() {
  const panel = useRef<HTMLDivElement>(null);
  useFillHeight(panel);
  const [meId, setMeId] = useState<string | null>(null);
  const [meRole, setMeRole] = useState<string | null>(null);

  const [tab, setTab] = useState<"OPEN" | "CLOSED">("OPEN");
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [active, setActive] = useState<SupportTicket | null>(null);

  // A-56 (W5b): every signed-in user can raise a ticket; staff answer them.
  const canRaise = !!meRole && meRole !== "ADMIN" && meRole !== "SUPER_ADMIN";
  const isAdmin = meRole === "ADMIN" || meRole === "SUPER_ADMIN";

  // Raise ticket modal (Lister only)
  const [raiseOpen, setRaiseOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("General");
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [createOk, setCreateOk] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Reply box (right pane)
  const [reply, setReply] = useState("");
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [replyErr, setReplyErr] = useState<string | null>(null);
  const [replying, setReplying] = useState(false);

  useEffect(() => {
    (async () => {
      const wrapped = await apiGet("/auth/me");
      const data = unwrap(wrapped);
      setMeId(data?.id || data?.user?.id || null);
      setMeRole(data?.role || data?.user?.role || null);
    })().catch(() => {
      setMeId(null);
      setMeRole(null);
    });
  }, []);

  async function refreshList() {
    const rows = await SupportAPI.listTickets({ status: tab });
    const list = Array.isArray(rows) ? rows : [];
    setTickets(list);

    if (activeId && !list.some((t) => t.id === activeId)) {
      setActiveId(null);
      setActive(null);
    }
  }

  async function loadTicket(id: string) {
    setActiveId(id);
    setActive(null);
    const t = await SupportAPI.getTicket(id);
    setActive(t);
  }

  useEffect(() => {
    refreshList().catch(() => setTickets([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // W5 CF-5: a reply or a new ticket appears live (the open ticket is re-read without losing the reader's place).
  const { socket } = useSocket();
  useEffect(() => {
    if (!socket) return;
    const onSupport = (p: { ticketId?: string }) => {
      refreshList().catch(() => {});
      if (p?.ticketId && p.ticketId === activeId) SupportAPI.getTicket(p.ticketId).then(setActive).catch(() => {});
    };
    socket.on("support:new", onSupport);
    return () => {
      socket.off("support:new", onSupport);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, activeId, tab]);

  const openCount = useMemo(() => tickets.filter((t) => t.status === "OPEN").length, [tickets]);

  function validateFiles(next: File[], setErr: (s: string | null) => void) {
    if (next.length > MAX_FILES) {
      setErr(`Only ${MAX_FILES} attachments are allowed.`);
      return false;
    }
    const tooBig = next.find((f) => !isUnder5MB(f));
    if (tooBig) {
      setErr(`"${tooBig.name}" is larger than ${MAX_MB}MB. Please upload a smaller file.`);
      return false;
    }
    setErr(null);
    return true;
  }

  async function submitTicket() {
    setCreateErr(null);
    setCreateOk(null);

    if (!subject.trim()) return setCreateErr("Subject is required.");
    if (!message.trim()) return setCreateErr("Message is required.");
    if (!validateFiles(files, setCreateErr)) return;

    try {
      setCreating(true);
      const created = await SupportAPI.createTicket({
        subject: subject.trim(),
        category: category.trim() || "General",
        message: message.trim(),
        files,
      });

      setCreateOk(`Ticket sent successfully: #${created.ticketNumber}`);
      await refreshList();

      // Auto open created ticket and clear form
      if (created?.id) await loadTicket(created.id);
      setSubject("");
      setCategory("General");
      setMessage("");
      setFiles([]);
    } catch (e: any) {
      setCreateErr(e?.message || "Failed to send ticket.");
    } finally {
      setCreating(false);
    }
  }

  async function sendReply() {
    if (!activeId) return;
    setReplyErr(null);

    if (!reply.trim()) return setReplyErr("Reply message is required.");
    if (!validateFiles(replyFiles, setReplyErr)) return;

    try {
      setReplying(true);
      await SupportAPI.replyToTicket(activeId, { content: reply.trim(), files: replyFiles });
      setReply("");
      setReplyFiles([]);
      await loadTicket(activeId);
      await refreshList();
    } catch (e: any) {
      setReplyErr(e?.message || "Failed to send reply.");
    } finally {
      setReplying(false);
    }
  }

  async function toggleStatus() {
    if (!activeId || !active) return;
    const next = active.status === "OPEN" ? "CLOSED" : "OPEN";
    await SupportAPI.setTicketStatus(activeId, next);
    await loadTicket(activeId);
    await refreshList();
  }

  return (
    <div ref={panel} className="grid min-h-0 grid-cols-1 gap-4 md:grid-cols-[320px_1fr] lg:grid-cols-[360px_1fr]" data-testid="support-panel">
      {/* W7e (A-65): one h1 per page, hidden visually (the ticket list's title shows "Support"). */}
      <h1 className="sr-only">Support</h1>

      {/* W7i (Messages board): the ticket list, under the inbox sections. */}
      <section aria-labelledby="support-title" className={`flex min-h-0 flex-col overflow-hidden rounded-[18px] border border-[#E8EBF0] bg-white ${activeId ? "hidden md:flex" : "flex"}`}>
        <div className="space-y-3 border-b border-[#E8EBF0] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 id="support-title" className="text-base font-bold text-[#00214F]">
              Support <span className="ml-1 text-xs font-normal text-[#5F6673]">{tab === "OPEN" ? `${openCount} open` : `${tickets.length} closed`}</span>
            </h2>
            {canRaise && (
              <Button
                size="sm"
                onClick={() => {
                  setCreateErr(null);
                  setCreateOk(null);
                  setRaiseOpen(true);
                }}
              >
                Raise a Ticket
              </Button>
            )}
          </div>
          <InboxTabs current="SUPPORT" />
          <FilterTabs
            label="Ticket status"
            options={[
              { value: "OPEN", label: "Open" },
              { value: "CLOSED", label: "Closed" },
            ]}
            value={tab}
            onChange={(v) => setTab(v as "OPEN" | "CLOSED")}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {tickets.length === 0 ? (
            <div className="p-6 text-center text-sm text-[#5F6673]">
              <p className="font-semibold text-[#1E1E1E]">No tickets yet.</p>
              <p className="mt-1">{canRaise ? "Raise a ticket and CribSpot support will answer here." : "New tickets from customers, guests, hosts and listers appear here."}</p>
            </div>
          ) : (
            <ul className="divide-y divide-[#EEF1F5]">
              {tickets.map((t) => {
                const on = activeId === t.id;
                const who = isAdmin && t.createdBy ? t.createdBy.name || "User" : "CribSpot support";
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      aria-current={on ? "true" : undefined}
                      onClick={() => loadTicket(t.id)}
                      className={`dash-focus flex w-full items-start gap-3 px-4 py-3 text-left transition-colors ${on ? "bg-[#EAF3FE]" : "hover:bg-[#F6F8FB]"}`}
                    >
                      <Avatar name={who} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-[#1E1E1E]">{t.subject}</span>
                          <span className="shrink-0 text-[11px] text-[#5F6673]">{fmtDate(t.updatedAt || t.createdAt)}</span>
                        </span>
                        <span className="block truncate text-xs text-[#5F6673]">
                          #{t.ticketNumber} · {t.category || "General"}
                          {isAdmin && t.createdBy ? ` · ${t.createdBy.name || "User"} (${roleName(t.createdBy.role)})` : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* The ticket conversation; the reply box stays pinned below the messages. */}
      <div className={`min-h-0 overflow-hidden rounded-[18px] border border-[#E8EBF0] bg-white ${activeId ? "block" : "hidden md:block"}`}>
        {!active ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 p-8 text-center text-sm text-[#5F6673]">
            {activeId ? (
              "Loading…"
            ) : (
              <>
                <p className="font-semibold text-[#1E1E1E]">Select a ticket</p>
                <p>Pick a ticket on the left to view the conversation.</p>
              </>
            )}
          </div>
        ) : (
          <div className="flex h-full min-h-0 flex-col">
            <div className="flex shrink-0 items-center gap-3 border-b border-[#E8EBF0] px-3 py-3 md:px-4">
              <button
                type="button"
                onClick={() => {
                  setActiveId(null);
                  setActive(null);
                }}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg hover:bg-secondary md:hidden"
                aria-label="Back to tickets"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden />
              </button>
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-bold text-[#00214F]">
                  Ticket #{active.ticketNumber} · {active.subject}
                </h2>
                <p className="truncate text-sm text-[#5F6673]">
                  {active.category || "General"} · created {fmtDate(active.createdAt)}
                </p>
              </div>
              <StatusPill tone={active.status === "OPEN" ? "blue" : "grey"}>{active.status === "OPEN" ? "Open" : "Closed"}</StatusPill>
              <Button variant="outline" size="sm" onClick={toggleStatus}>
                {active.status === "OPEN" ? "Close" : "Reopen"}
              </Button>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[#F6F8FB] p-3 md:p-4" aria-live="polite">
              {(active.messages || []).map((m) => {
                const senderLabel = labelForSender(meId, m);
                const mine = !!meId && m.senderId === meId;
                return (
                  <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm md:max-w-[75%] ${mine ? "rounded-br-md bg-[#004AAD] text-white" : "rounded-bl-md border border-[#E8EBF0] bg-white"}`}>
                      <div className={`flex items-center justify-between gap-3 text-[11px] font-semibold ${mine ? "text-white/90" : "text-[#5F6673]"}`}>
                        <span className="truncate">{senderLabel}</span>
                        <span className="font-normal">{fmtDate(m.createdAt)}</span>
                      </div>
                      <div className="mt-1 whitespace-pre-wrap break-words">{m.content}</div>

                      {Array.isArray(m.supportAttachments) && m.supportAttachments.length > 0 && (
                        <div className="mt-3 grid grid-cols-1 gap-2 text-[#1E1E1E] md:grid-cols-2">{m.supportAttachments.map((a) => renderAttachment(a))}</div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="shrink-0 space-y-2 border-t border-[#E8EBF0] bg-white p-2 md:p-3">
              <label htmlFor="support-reply" className="sr-only">
                Reply
              </label>
              <Textarea id="support-reply" rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a reply…" className="rounded-xl border-[#D5DCE6] bg-[#F6F8FB] focus:bg-white" />
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="support-reply-files" className="dash-focus inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[#D5DCE6] bg-white px-3 text-sm font-semibold text-[#3D4552] hover:bg-[#F6F8FB]">
                  <Paperclip className="h-4 w-4" aria-hidden /> Attach
                </label>
                <input
                  id="support-reply-files"
                  type="file"
                  multiple
                  className="sr-only"
                  aria-describedby="support-reply-files-hint"
                  onChange={(e) => {
                    const incoming = e.target.files ? Array.from(e.target.files) : [];
                    const next = [...replyFiles, ...incoming];

                    if (next.length > MAX_FILES) {
                      setReplyErr(`Only ${MAX_FILES} attachments are allowed.`);
                      return;
                    }
                    const tooBig = next.find((f) => !isUnder5MB(f));
                    if (tooBig) {
                      setReplyErr(`"${tooBig.name}" is larger than ${MAX_MB}MB. Please upload a smaller file.`);
                      return;
                    }

                    setReplyErr(null);
                    setReplyFiles(next);
                  }}
                />
                <span id="support-reply-files-hint" className="text-xs text-[#5F6673]">
                  {replyFiles.length ? `Selected: ${replyFiles.map((f) => f.name).join(", ")}` : `Up to ${MAX_FILES} files, ${MAX_MB}MB each`}
                </span>
                {replyFiles.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setReplyFiles([])}>
                    Clear
                  </Button>
                )}
                <Button onClick={sendReply} disabled={replying} className="ml-auto">
                  {replying ? "Sending…" : "Send reply"}
                </Button>
              </div>
              {replyErr && (
                <p className="text-sm text-[#B3261E]" role="alert">
                  {replyErr}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Raise ticket modal */}
      <Dialog open={raiseOpen} onOpenChange={setRaiseOpen}>
        <DialogContent className="sm:max-w-[720px]">
          <DialogHeader>
            <DialogTitle>Raise a Ticket</DialogTitle>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="st-subject" className="text-sm font-medium">Subject</label>
              <Input id="st-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Payment issue" />
            </div>

            <div className="space-y-1">
              <label htmlFor="st-category" className="text-sm font-medium">Category</label>
              <Input id="st-category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="General" />
            </div>

            <div className="space-y-1">
              <label htmlFor="st-message" className="text-sm font-medium">Message</label>
              <Textarea id="st-message" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Describe the issue…" />
            </div>

            <div className="space-y-1">
              <label htmlFor="st-files" className="text-sm font-medium">Attachments (max {MAX_FILES}, {MAX_MB}MB each)</label>
              <Input
                id="st-files"
                type="file"
                multiple
                onChange={(e) => {
                  const incoming = e.target.files ? Array.from(e.target.files) : [];
                  const next = [...files, ...incoming];

                  if (next.length > MAX_FILES) {
                    setCreateErr(`Only ${MAX_FILES} attachments are allowed.`);
                    return;
                  }
                  const tooBig = next.find((f) => !isUnder5MB(f));
                  if (tooBig) {
                    setCreateErr(`"${tooBig.name}" is larger than ${MAX_MB}MB. Please upload a smaller file.`);
                    return;
                  }

                  setCreateErr(null);
                  setFiles(next);
                }}
              />

              {files.length > 0 && (
                <div className="text-xs text-[#5F6673]">
                  Selected: {files.map((f) => f.name).join(", ")}
                  <Button variant="ghost" size="sm" className="ml-2" onClick={() => setFiles([])}>
                    clear
                  </Button>
                </div>
              )}
            </div>

            {createOk && <p className="text-sm text-[#1D6B3E]" role="status">{createOk}</p>}
            {createErr && <p className="text-sm text-[#B3261E]" role="alert">{createErr}</p>}
          </div>

          <DialogFooter className="mt-4">
            <Button type="button" variant="outline" onClick={() => setRaiseOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitTicket} disabled={creating}>
              {creating ? "Sending…" : "Send ticket"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}