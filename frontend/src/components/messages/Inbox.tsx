// frontend/src/components/messages/Inbox.tsx — the Inbox archetype (W5 CF-5, W7i Messages board). The panel fills
// the screen below its top edge (and above the on-screen keyboard); messages scroll inside it and the composer stays
// pinned. Tabs All, Bookings, Rentals filter the conversations; Support links to the tickets. On phones the list is
// one screen and the conversation another, with a back arrow.
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { apiGet } from "@/lib/api";
import type { Thread } from "@/types/messages";

import ThreadList from "./ThreadList";
import ThreadView from "./ThreadView";
import { MessagesAPI } from "./api";
import InboxTabs, { type InboxFilter } from "./InboxTabs";
import { useFillHeight } from "./useFillHeight";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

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

export default function Inbox({
  title = "Inbox",
  fixedFilter,
  allowNew = true,
}: {
  /** The list's heading (visible). */
  title?: string;
  /** W7i: show only this section, without tabs (the Leads page shows rental enquiries). */
  fixedFilter?: InboxFilter;
  /** The "New message" button (to CribSpot staff by email). */
  allowNew?: boolean;
}) {
  const [meId, setMeId] = useState<string | undefined>();
  const [active, setActive] = useState<Thread | null>(null);
  const [activeFull, setActiveFull] = useState<Thread | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [listKey, setListKey] = useState(0);

  const panel = useRef<HTMLDivElement>(null);
  useFillHeight(panel);

  // W7i: the section shown; ?tab=bookings|rentals opens it (links from the Support page).
  const [filter, setFilter] = useState<InboxFilter>(() => {
    if (fixedFilter) return fixedFilter;
    if (typeof window === "undefined") return "ALL";
    const t = new URLSearchParams(window.location.search).get("tab");
    return t === "bookings" ? "BOOKINGS" : t === "rentals" ? "RENTALS" : "ALL";
  });

  // New message modal
  const [open, setOpen] = useState(false);
  const [toEmail, setToEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const wrapped = await apiGet("/auth/me");
        const data = unwrap(wrapped);
        setMeId(data?.id || data?.user?.id);
      } catch {
        setMeId(undefined);
      }
    })();
  }, []);

  useEffect(() => {
    if (!active?.id) {
      setActiveFull(null);
      return;
    }

    MessagesAPI.getThread(active.id)
      .then((t) => setActiveFull(t))
      .catch(() => setActiveFull(active));
  }, [active?.id, reloadKey]);

  // U-11: /dashboard/messages?reservation=<id> (or ?thread=<id>) opens that booking's conversation.
  const [wanted] = useState(() => {
    if (typeof window === "undefined") return null;
    const q = new URLSearchParams(window.location.search);
    return { reservation: q.get("reservation"), thread: q.get("thread") };
  });
  const [deepLinkMissing, setDeepLinkMissing] = useState(false);
  const onLoaded = (threads: Thread[]) => {
    if (!wanted || (!wanted.reservation && !wanted.thread) || active) return;
    const hit = threads.find((t) => (wanted.thread && t.id === wanted.thread) || (wanted.reservation && t.reservationId === wanted.reservation));
    if (hit) setActive(hit);
    else setDeepLinkMissing(true);
  };

  const onPick = (t: Thread) => {
    setActive(t);
    setReloadKey((x) => x + 1);
  };
  const onBack = () => {
    setActive(null);
    setListKey((x) => x + 1);
  };

  const canSend = useMemo(() => {
    const e = toEmail.trim();
    return e.includes("@") && body.trim().length > 0;
  }, [toEmail, body]);

  const createAndSend = async () => {
    setErr(null);
    if (!canSend) return;

    try {
      setBusy(true);

      const email = toEmail.trim().toLowerCase();

      // 1) validate recipient
      const v = await MessagesAPI.validateRecipient(email);
      if (!v?.ok) {
        throw new Error("No user found with that email. Please confirm the address and try again.");
      }

      // 2) ensure thread exists (the server refuses pairs outside a listing, booking or support context, CF-5)
      const started = await MessagesAPI.startDirectByEmail({
        email,
        subject: subject.trim() || undefined,
      });
      const thread = started?.thread;
      if (!thread?.id) throw new Error("Failed to start conversation.");

      // 3) send first message
      await MessagesAPI.send({ threadId: thread.id, content: body.trim() });

      // 4) open it
      setActive(thread);
      setReloadKey((x) => x + 1);
      setListKey((x) => x + 1);

      setOpen(false);
      setToEmail("");
      setSubject("");
      setBody("");
    } catch (e: any) {
      setErr(e?.message || "Failed to send");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={panel} className="grid min-h-0 grid-cols-1 gap-4 md:grid-cols-[320px_1fr] lg:grid-cols-[360px_1fr]" data-testid="messages-panel">
      <section aria-labelledby="inbox-title" className={`flex min-h-0 flex-col overflow-hidden rounded-[18px] border border-[#E8EBF0] bg-white ${active ? "hidden md:flex" : "flex"}`}>
        <div className="space-y-3 border-b border-[#E8EBF0] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 id="inbox-title" className="text-base font-bold text-[#00214F]">
              {title}
            </h2>
            {allowNew ? (
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button size="sm">
                  New message
                </Button>
              </DialogTrigger>
  
              <DialogContent className="sm:max-w-[560px]">
                <DialogHeader>
                  <DialogTitle>New message</DialogTitle>
                </DialogHeader>
  
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="nm-to">To (email address) *</Label>
                    <Input id="nm-to" type="email" required value={toEmail} onChange={(e) => setToEmail(e.target.value)} placeholder="name@example.com" />
                  </div>
  
                  <div className="space-y-1">
                    <Label htmlFor="nm-subject">Subject (optional)</Label>
                    <Input id="nm-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
                  </div>
  
                  <div className="space-y-1">
                    <Label htmlFor="nm-body">Message *</Label>
                    <Textarea id="nm-body" required rows={6} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write your message…" />
                  </div>
                  {!canSend && !err ? <p className="text-xs text-[#5F6673]">Enter an email address and a message to send.</p> : null}
                  <p className="text-xs text-[#5F6673]">You can write to CribSpot support. To reach a lister or a host, use the listing page or your booking.</p>
  
                  {err && <p className="text-sm text-[#B3261E]" role="alert">{err}</p>}
                </div>
  
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                    Cancel
                  </Button>
                  <Button disabled={!canSend || busy} onClick={createAndSend}>
                    {busy ? "Sending…" : "Send"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            ) : null}
          </div>
          {fixedFilter ? null : <InboxTabs current={filter} onPick={setFilter} />}
        </div>

        {deepLinkMissing ? (
          <p className="border-b border-[#E8EBF0] bg-[#FFF3D6] p-3 text-sm text-[#8A5A00]" role="status">
            The conversation for this booking was not found. Choose one below or start a new message.
          </p>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ThreadList activeId={active?.id} onPick={onPick} meId={meId} onLoaded={onLoaded} refreshKey={listKey} filter={filter} />
        </div>
      </section>

      <div className={`min-h-0 overflow-hidden rounded-[18px] border border-[#E8EBF0] bg-white ${active ? "block" : "hidden md:block"}`}>
        {!activeFull ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 p-8 text-center text-sm text-[#5F6673]">
            {active ? (
              "Loading…"
            ) : (
              <>
                <p className="font-semibold text-[#1E1E1E]">Choose a conversation.</p>
                <p>Messages with guests, hosts, listers and CribSpot open here.</p>
              </>
            )}
          </div>
        ) : (
          <ThreadView thread={activeFull} meId={meId} onBack={onBack} onActivity={() => setListKey((x) => x + 1)} />
        )}
      </div>
    </div>
  );
}
