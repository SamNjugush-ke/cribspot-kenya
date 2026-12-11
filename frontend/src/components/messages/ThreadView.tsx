// frontend/src/components/messages/ThreadView.tsx — one conversation (W5 CF-5). The header names the other party
// and the context (booking code or listing title, linked). Messages scroll inside the panel; the composer stays
// pinned below them. Opening the thread and each new message scroll to the newest one, unless the reader has
// scrolled up (then a "New messages ↓" pill appears). Scrolling to the top loads older messages and keeps the
// reading position. Sending shows sending, sent and failed (with Retry). Incoming messages appear live.
"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, Check, RotateCcw } from "lucide-react";
import type { Thread, Message, Participant, UserLite } from "@/types/messages";
import { MessagesAPI } from "./api";
import Composer from "./Composer";
import { useSocket } from "@/contexts/SocketProvider";
import { roleName } from "@/lib/routes";
import { dateTimeLabel, dayLabel, timeLabel } from "@/lib/format";
import { Avatar } from "./InboxTabs";
import { counterpartLabel } from "./ThreadList";

/** W7i: the day heading above each day's messages ("Today", "Yesterday" or the date). */
function dayHeading(iso: string) {
  const d = new Date(iso);
  const t = new Date();
  const y = new Date(t);
  y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return dayLabel(iso);
}

type Shown = Message & { localStatus?: "sending" | "failed" };

function senderLabel(msg: Message, meId: string | undefined, participants: Participant[]) {
  if (meId && msg.senderId === meId) return "You";
  const u = participants.find((x) => x.userId === msg.senderId)?.user as UserLite | undefined;
  return u?.name?.trim() || (u?.role ? roleName(u.role) : "CribSpot member");
}

/** The conversation's context, as a link the viewer can open. */
function contextLink(t: Thread, meId?: string): { href: string; label: string } | null {
  if (t.reservation) {
    const r = t.reservation;
    const href = meId === r.guestId ? `/dashboard/trips/${r.id}` : meId === r.hostId ? `/dashboard/lister/reservations/${r.id}` : `/dashboard/super/bnb/reservations/${r.id}`;
    return { href, label: `Booking ${r.code}` };
  }
  if (t.property) return { href: `/rentals/${t.property.id}`, label: t.property.title };
  if (t.stayListing) return { href: `/stays/${t.stayListing.slug}`, label: t.stayListing.title };
  return null;
}

export default function ThreadView({ thread, meId, onBack, onActivity }: { thread: Thread; meId?: string; onBack?: () => void; onActivity?: () => void }) {
  const [messages, setMessages] = useState<Shown[]>(thread.messages || []);
  const [hasMore, setHasMore] = useState(!!thread.hasMore);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const atBottom = useRef(true);
  const restore = useRef<{ height: number; top: number } | null>(null);
  const stick = useRef<"instant" | "smooth" | null>("instant");

  useEffect(() => {
    setMessages(thread.messages || []);
    setHasMore(!!thread.hasMore);
    setNewCount(0);
    stick.current = "instant";
    MessagesAPI.markRead(thread.id).catch(() => {});
  }, [thread.id, thread.messages, thread.hasMore]);

  // Keep the reading position when older messages are prepended; otherwise stick to the newest when asked.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (restore.current) {
      el.scrollTop = el.scrollHeight - restore.current.height + restore.current.top;
      restore.current = null;
      return;
    }
    if (stick.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: stick.current === "smooth" ? "smooth" : "auto" });
      stick.current = null;
      atBottom.current = true;
    }
  }, [messages]);

  const toBottom = () => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
    setNewCount(0);
  };

  const loadOlder = useCallback(async () => {
    const el = listRef.current;
    const first = messages.find((m) => !m.localStatus);
    if (!el || !first || loadingOlder || !hasMore) return;
    setLoadingOlder(true);
    try {
      const page = await MessagesAPI.getThread(thread.id, first.id);
      restore.current = { height: el.scrollHeight, top: el.scrollTop };
      setMessages((cur) => [...(page.messages || []).filter((m) => !cur.some((x) => x.id === m.id)), ...cur]);
      setHasMore(!!page.hasMore);
    } finally {
      setLoadingOlder(false);
    }
  }, [messages, loadingOlder, hasMore, thread.id]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (atBottom.current) setNewCount(0);
    if (el.scrollTop < 60) void loadOlder();
  };

  // A message that arrives while this conversation is open is shown at once (U-12, CF-5).
  const { socket } = useSocket();
  useEffect(() => {
    if (!socket) return;
    const onNew = (p: { conversationId?: string; message?: Message }) => {
      if (p?.conversationId !== thread.id || !p.message) return;
      const m = p.message;
      if (m.senderId === meId) return; // our own messages are already shown by send()
      setMessages((cur) => (cur.some((x) => x.id === m.id) ? cur : [...cur, m]));
      if (atBottom.current) stick.current = "smooth";
      else setNewCount((n) => n + 1);
      MessagesAPI.markRead(thread.id).catch(() => {});
    };
    socket.on("msg:new", onNew);
    return () => {
      socket.off("msg:new", onNew);
    };
  }, [socket, thread.id, meId]);

  const deliver = async (localId: string, content: string) => {
    try {
      const res = (await MessagesAPI.send({ threadId: thread.id, content })) as Message;
      setMessages((cur) => cur.map((m) => (m.id === localId ? { ...res, localStatus: undefined } : m)).filter((m, i, all) => all.findIndex((x) => x.id === m.id) === i));
      onActivity?.();
    } catch {
      setMessages((cur) => cur.map((m) => (m.id === localId ? { ...m, localStatus: "failed" } : m)));
    }
  };

  const send = (content: string) => {
    const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const m: Shown = { id: localId, conversationId: thread.id, senderId: meId || "me", receiverId: "", content, sentAt: new Date().toISOString(), localStatus: "sending" };
    stick.current = "smooth";
    setMessages((cur) => [...cur, m]);
    void deliver(localId, content);
  };

  const retry = (m: Shown) => {
    setMessages((cur) => cur.map((x) => (x.id === m.id ? { ...x, localStatus: "sending" } : x)));
    void deliver(m.id, m.content);
  };

  const withWhom = useMemo(() => counterpartLabel(thread, meId), [thread, meId]);
  const ctx = useMemo(() => contextLink(thread, meId), [thread, meId]);
  const isBroadcast = thread.type === "BROADCAST";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-[#E8EBF0] px-3 py-3 md:px-4">
        {onBack ? (
          <button type="button" onClick={onBack} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg hover:bg-secondary md:hidden" aria-label="Back to conversations">
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </button>
        ) : null}
        <Avatar name={withWhom} />
        <div className="min-w-0">
          <h2 className="truncate font-bold text-[#00214F]" data-testid="thread-title">
            {withWhom}
          </h2>
          {ctx ? (
            <Link href={ctx.href} className="block truncate text-sm font-semibold text-[#004AAD] hover:underline">
              {ctx.label}
            </Link>
          ) : thread.subject ? (
            <p className="truncate text-sm text-[#5F6673]">{thread.subject}</p>
          ) : null}
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={listRef} onScroll={onScroll} className="h-full space-y-3 overflow-y-auto bg-[#F6F8FB] p-3 md:p-4" data-testid="message-list" aria-live="polite">
          {hasMore ? (
            <p className="text-center text-xs text-[#5F6673]">{loadingOlder ? "Loading earlier messages…" : "Scroll up for earlier messages"}</p>
          ) : null}
          {messages.map((m, i) => {
            const mine = m.senderId === meId || m.senderId === "me";
            const day = dayHeading(m.sentAt);
            const newDay = i === 0 || dayHeading(messages[i - 1].sentAt) !== day;
            return (
              <div key={m.id}>
                {newDay ? (
                  <p className="my-2 text-center">
                    <span className="rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-[#5F6673] shadow-sm">{day}</span>
                  </p>
                ) : null}
              <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm md:max-w-[75%] ${mine ? "rounded-br-md bg-[#004AAD] text-white" : "rounded-bl-md border border-[#E8EBF0] bg-white"}`}>
                  <div className={`text-[11px] font-semibold ${mine ? "text-white/90" : "text-[#5F6673]"}`}>{senderLabel(m, meId, thread.participants)}</div>
                  <div className="mt-1 whitespace-pre-wrap break-words">{m.content}</div>
                  <div className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${mine ? "text-white/80" : "text-[#5F6673]"}`}>
                    {m.localStatus === "sending" ? (
                      <span>Sending…</span>
                    ) : m.localStatus === "failed" ? (
                      <button type="button" onClick={() => retry(m)} className="inline-flex items-center gap-1 rounded bg-white/90 px-1.5 py-0.5 font-semibold text-red-700">
                        <RotateCcw className="h-3 w-3" aria-hidden /> Not sent — Retry
                      </button>
                    ) : (
                      <>
                        <time dateTime={m.sentAt} title={dateTimeLabel(m.sentAt)}>{timeLabel(m.sentAt)}</time>
                        {mine ? (
                          <span className="inline-flex items-center" aria-label="Sent">
                            <Check className="h-3 w-3" aria-hidden />
                          </span>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              </div>
              </div>
            );
          })}
        </div>
        {newCount > 0 ? (
          <button type="button" onClick={toBottom} className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-[#004AAD] px-3 py-1.5 text-xs font-semibold text-white shadow-lg">
            New messages <ArrowDown className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : null}
      </div>

      <div className="shrink-0 border-t border-[#E8EBF0] bg-white p-2 md:p-3">
        {isBroadcast ? <p className="text-sm text-[#5F6673]">Announcements cannot be answered.</p> : <Composer onSend={send} label={`Message to ${withWhom}`} />}
      </div>
    </div>
  );
}
