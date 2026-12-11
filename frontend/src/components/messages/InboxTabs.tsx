// W7i (A-65, Messages board): the inbox sections All, Bookings, Rentals and Support. Conversations filter in place;
// Support (tickets) is its own page, so its tab is a link, as are the conversation tabs when shown on the Support page.
"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";

export type InboxFilter = "ALL" | "BOOKINGS" | "RENTALS";
export const INBOX_TABS: { value: InboxFilter | "SUPPORT"; label: string; href: string }[] = [
  { value: "ALL", label: "All", href: "/dashboard/messages" },
  { value: "BOOKINGS", label: "Bookings", href: "/dashboard/messages?tab=bookings" },
  { value: "RENTALS", label: "Rentals", href: "/dashboard/messages?tab=rentals" },
  { value: "SUPPORT", label: "Support", href: "/dashboard/messages/support" },
];

const pill = (on: boolean) =>
  cn(
    "dash-focus inline-flex h-8 items-center rounded-full px-3 text-sm font-semibold transition-colors",
    on ? "bg-[#004AAD] text-white" : "bg-[#F1F4F8] text-[#3D4552] hover:bg-[#E5EBF3]"
  );

export default function InboxTabs({ current, onPick }: { current: InboxFilter | "SUPPORT"; onPick?: (f: InboxFilter) => void }) {
  return (
    <nav aria-label="Inbox sections" className="flex flex-wrap gap-1.5">
      {INBOX_TABS.map((t) => {
        const on = current === t.value;
        if (onPick && t.value !== "SUPPORT") {
          return (
            <button key={t.value} type="button" aria-pressed={on} onClick={() => onPick(t.value as InboxFilter)} className={pill(on)}>
              {t.label}
            </button>
          );
        }
        return (
          <Link key={t.value} href={t.href} aria-current={on ? "page" : undefined} className={pill(on)}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function initials(name?: string | null) {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "CS";
  return ((parts[0][0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0][1] || "")).toUpperCase();
}

export function Avatar({ name, className }: { name?: string | null; className?: string }) {
  return (
    <span aria-hidden className={cn("inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EAF3FE] text-xs font-bold text-[#004AAD]", className)}>
      {initials(name)}
    </span>
  );
}
