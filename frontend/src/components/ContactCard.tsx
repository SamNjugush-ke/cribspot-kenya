"use client";

import Link from "next/link";
import { useState } from "react";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Eye, Mail, Share2 } from "lucide-react";
import { PhoneReveal } from "@/components/contact/PhoneReveal";
import { apiPost } from "@/lib/api";
import { revealListerContact, type ContactChannel } from "@/lib/api/client";
import { notify } from "@/lib/feedback";


type Props = {
  lister?: { id: string; name: string };
  propertyId: string;
};

const REVEAL_ERRORS: Record<string, string> = {
  RATE_LIMITED: "You have viewed many contacts recently. Please try again later.",
  CONTACT_NOT_AVAILABLE: "The lister has not shared this detail.",
  LISTING_NOT_FOUND: "This listing is no longer available.",
};

export default function ContactCard({ lister, propertyId }: Props) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestName, setGuestName] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentNote, setSentNote] = useState<string | null>(null);

  // Masked contact (T-033, §16.8): each detail is fetched only when the visitor asks for it.
  const [revealed, setRevealed] = useState<{ phone?: string; email?: string }>({});
  const [revealing, setRevealing] = useState<ContactChannel | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);
  // U-22: a detail the lister has not shared is not offered again.
  const [unavailable, setUnavailable] = useState<{ phone?: boolean; email?: boolean }>({});

  async function reveal(channel: ContactChannel) {
    setRevealing(channel);
    setRevealError(null);
    const r = await revealListerContact(propertyId, channel);
    setRevealing(null);
    if (r.ok) setRevealed((prev) => ({ ...prev, [channel]: r.value }));
    else if (r.code === "CONTACT_NOT_AVAILABLE") {
      setUnavailable((prev) => ({ ...prev, [channel]: true }));
      setRevealError("The lister has not shared an email address. Send a message instead.");
    } else setRevealError(REVEAL_ERRORS[r.code] ?? "We could not show this detail. Please try again.");
  }

  const isAuthed =
    typeof window !== "undefined" && !!localStorage.getItem("rk_token");

  // Signed in: the message goes to the lister's inbox, in the conversation linked to this
  // listing (R-M25). Guest: it goes to the CribSpot team through the contact form.
  async function sendMessage() {
    if (!message.trim()) return;
    setSending(true);
    setSendError(null);
    const res = isAuthed
      ? await apiPost("/messages/threads", { propertyId, content: message.trim() })
      : await apiPost("/contact", {
          name: guestName.trim(),
          email: guestEmail.trim(),
          category: "general",
          subject: `Enquiry about listing ${propertyId}`,
          message: message.trim(),
        });
    setSending(false);
    if (!res.ok) {
      setSendError((res.json as { message?: string } | null)?.message || "Your message could not be sent. Please try again.");
      return;
    }
    setOpen(false);
    setMessage("");
    setGuestEmail("");
    setGuestName("");
    // U-20: a visible confirmation, with the way to the reply.
    const note = isAuthed ? "Message sent. Replies appear in Messages." : "Message sent. We will get back to you by email.";
    setSentNote(note);
    notify(note);
  }

  async function shareListing() {
    const url = typeof window !== "undefined" ? window.location.href : "";
    try {
      if (navigator.share) {
        await navigator.share({
          title: lister?.name
            ? `Contact ${lister.name}`
            : "Property Listing",
          url,
        });
      } else {
        await navigator.clipboard.writeText(url);
        notify("Link copied to clipboard.");
      }
    } catch {}
  }

  return (
    <div className="rounded-xl border bg-white p-4 shadow space-y-4">
      <h3 className="text-lg font-semibold">Contact the lister</h3>
      {lister ? (
        <>
          <p className="text-brand-blue font-medium">{lister.name}</p>

          <div className="space-y-2" aria-live="polite">
            <PhoneReveal who="lister" reveal={() => revealListerContact(propertyId, "phone")} />

            {revealed.email ? (
              <p className="text-gray-800 text-sm flex items-center gap-2 break-all">
                <Mail className="h-4 w-4 text-brand-blue shrink-0" aria-hidden="true" />
                <a className="underline hover:text-brand-blue" href={`mailto:${revealed.email}`}>{revealed.email}</a>
              </p>
            ) : unavailable.email ? null : (
              <Button
                type="button"
                variant="outline"
                className="w-full justify-start gap-2"
                aria-label="Show email address of the lister"
                disabled={revealing !== null}
                onClick={() => reveal("email")}
              >
                <Eye className="h-4 w-4" aria-hidden="true" />
                <span>Show email</span>
                <span className="ml-auto tracking-widest text-gray-500" aria-hidden="true">•••••@•••••</span>
              </Button>
            )}

            {revealError && <p className="text-sm text-red-700">{revealError}</p>}
          </div>

          <Button
            variant="secondary"
            className="w-full mt-3 flex items-center gap-2"
            onClick={shareListing}
          >
            <Share2 className="h-4 w-4" aria-hidden /> Share listing
          </Button>

          <Button
            className="w-full bg-brand-blue text-white hover:bg-brand-blue/90"
            onClick={() => setOpen(true)}
          >
            Send a message
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-gray-600">
            Sign in or continue as guest to message the lister.
          </p>
          <Button
            className="mt-3 w-full bg-brand-blue text-white hover:bg-brand-blue/90"
            onClick={() => setOpen(true)}
          >
            Contact Us
          </Button>
        </>
      )}

      {sentNote && (
        <p className="rounded-lg bg-green-50 p-2 text-sm text-green-900" role="status">
          {sentNote}{" "}
          {isAuthed ? (
            <Link href="/dashboard/messages" className="font-medium underline">
              Open Messages
            </Link>
          ) : null}
        </p>
      )}

      {/* Dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Contact {lister?.name || "Lister / Admin"}
            </DialogTitle>
            <DialogDescription>
              Ask about availability, viewing, or more details.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {!isAuthed && (
              <>
                <div>
                  <Label htmlFor="cc-name">Your name *</Label>
                  <Input id="cc-name" required autoComplete="name" value={guestName} onChange={(e) => setGuestName(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="cc-email">Your email address *</Label>
                  <Input id="cc-email" type="email" required autoComplete="email" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} />
                </div>
              </>
            )}
            <div>
              <Label htmlFor="cc-message">Message *</Label>
              <textarea
                id="cc-message"
                required
                rows={5}
                className="w-full rounded border px-3 py-2 text-sm"
                placeholder="Hi, I'm interested in this property…"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </div>
            {!sending && (!message.trim() || (!isAuthed && (!guestEmail.trim() || !guestName.trim()))) ? (
              <p className="text-xs text-gray-600">{isAuthed ? "Write a message to send." : "Enter your name, email address and a message to send."}</p>
            ) : null}
          </div>
          {sendError && <p className="text-sm text-red-700" role="alert">{sendError}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={sending}
            >
              Cancel
            </Button>
            <Button
              onClick={sendMessage}
              disabled={sending || !message.trim() || (!isAuthed && (!guestEmail.trim() || !guestName.trim()))}
            >
              {sending ? "Sending…" : "Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
