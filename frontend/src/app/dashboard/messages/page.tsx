// frontend/src/app/dashboard/messages/page.tsx — Messages (W7i, Inbox archetype). One h1, hidden visually so the
// full-height inbox (CF-5) keeps its layout.
"use client";

import Inbox from "@/components/messages/Inbox";

export default function MessagesInboxPage() {
  return (
    <>
      <h1 className="sr-only">Messages</h1>
      <Inbox />
    </>
  );
}
