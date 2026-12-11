// frontend/src/components/messages/ThreadList.tsx
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSocket } from "@/contexts/SocketProvider";
import { MessagesAPI } from "./api";
import type { Thread, Message, UserLite } from "@/types/messages";
import { cn } from "@/lib/utils";
import { roleName } from "@/lib/routes";
import { dateTimeLabel, dayLabel, timeLabel } from "@/lib/format";
import { Avatar, type InboxFilter } from "./InboxTabs";

/** W7i: which inbox section a conversation belongs to (booking or stay; rental listing). */
export function threadSection(t: Thread): "BOOKINGS" | "RENTALS" | null {
  if (t.reservationId || t.stayListingId) return "BOOKINGS";
  if (t.propertyId) return "RENTALS";
  return null;
}

function shortWhen(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? timeLabel(iso) : dayLabel(iso);
}

function trim(text?: string, max = 48) {
  if (!text) return "";
  const t = text.trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

/**
 * U-12: the list names the OTHER person in the conversation (never the signed-in user), in plain words;
 * internal role codes and conversation types are never shown.
 */
export function counterpartLabel(thread: Thread, meId?: string | null) {
  const others = (thread.participants || []).filter((p) => !meId || p.userId !== meId);
  const u = (others[0]?.user ?? null) as UserLite | null;
  const name = u?.name?.trim();
  if (name && others.length > 1) return `${name} and ${others.length - 1} more`;
  if (name) return name;
  if (u?.role) return roleName(u.role);
  return thread.type === "SUPPORT" ? "CribSpot support" : "CribSpot member";
}

function lastLine(last: Message | undefined, meId?: string | null) {
  if (!last) return "No messages yet";
  return meId && last.senderId === meId ? `You: ${last.content}` : last.content;
}

export default function ThreadList({
  activeId,
  onPick,
  meId,
  onLoaded,
  refreshKey = 0,
  filter = "ALL",
}: {
  activeId?: string | null;
  onPick: (t: Thread) => void;
  meId?: string | null;
  /** Called once with the loaded threads (used to open a deep-linked conversation). */
  onLoaded?: (threads: Thread[]) => void;
  /** Bump to reload the list (after sending or starting a conversation). */
  refreshKey?: number;
  /** W7i: the inbox section shown (All, Bookings, Rentals). */
  filter?: InboxFilter;
}) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const first = useRef(true);

  const load = useCallback(async () => {
    try {
      const t = await MessagesAPI.listThreads("DIRECT");
      setThreads(t);
      setError(null);
      if (first.current) {
        first.current = false;
        onLoaded?.(t);
      }
    } catch (e: any) {
      setError(e?.message || "Your conversations could not be loaded.");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // W5 CF-5: the list follows new messages and reads live (order, last line and unread counts from the server).
  const { socket } = useSocket();
  useEffect(() => {
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 250);
    };
    socket.on("msg:new", soon);
    socket.on("msg:read", soon);
    socket.on("connect", soon);
    return () => {
      clearTimeout(timer);
      socket.off("msg:new", soon);
      socket.off("msg:read", soon);
      socket.off("connect", soon);
    };
  }, [socket, load]);

  const shown = filter === "ALL" ? threads : threads.filter((t) => threadSection(t) === filter);

  if (loading) return <div className="p-4 text-sm text-[#5F6673]">Loading conversations…</div>;
  if (error) return <div className="p-4 text-sm text-[#B3261E]">{error}</div>;
  if (!shown.length)
    return (
      <div className="p-6 text-center text-sm text-[#5F6673]">
        <p className="font-semibold text-[#1E1E1E]">{filter === "ALL" ? "No conversations yet." : filter === "BOOKINGS" ? "No booking conversations yet." : "No rental enquiries yet."}</p>
        <p className="mt-1">{filter === "RENTALS" ? "Messages about a rental listing appear here." : "Messages about bookings and listings appear here."}</p>
      </div>
    );

  return (
    <ul className="divide-y divide-[#EEF1F5]">
      {shown.map((t) => {
        const last = t.messages?.[0];
        const subject = trim(t.subject?.trim() ? t.subject : t.type === "SUPPORT" ? "Support" : "Conversation", 48);
        const sender = counterpartLabel(t, meId);
        const on = activeId === t.id;
        const unread = !!t.unread && !on;
        return (
          <li key={t.id}>
            <button
              type="button"
              aria-current={on ? "true" : undefined}
              onClick={() => onPick(t)}
              className={cn("dash-focus flex w-full items-start gap-3 px-4 py-3 text-left transition-colors", on ? "bg-[#EAF3FE]" : "hover:bg-[#F6F8FB]")}
            >
              <Avatar name={sender} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={cn("truncate text-sm", unread ? "font-bold text-[#00214F]" : "font-semibold text-[#1E1E1E]")}>{sender}</span>
                  {last?.sentAt ? (
                    <time dateTime={last.sentAt} title={dateTimeLabel(last.sentAt)} className="shrink-0 text-[11px] text-[#5F6673]">
                      {shortWhen(last.sentAt)}
                    </time>
                  ) : null}
                </span>
                <span className="block truncate text-xs text-[#5F6673]">{subject}</span>
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span className={cn("line-clamp-1 text-xs", unread ? "font-semibold text-[#1E1E1E]" : "text-[#3D4552]")}>{lastLine(last, meId)}</span>
                  {unread ? (
                    <span className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#004AAD] px-2 py-0.5 text-xs text-white" aria-label={`${t.unread} unread`}>
                      {t.unread}
                    </span>
                  ) : null}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
