// frontend/src/components/messages/Composer.tsx — W5 CF-5: the message box, pinned at the bottom of the thread.
// A textarea that grows to five lines, then scrolls. Enter sends and Shift+Enter adds a line on a keyboard; on
// touch screens Enter adds a line and the Send button sends. Send is disabled only while the text is empty.
"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";

const MAX_LINES = 5;
const LINE_PX = 24;

export default function Composer({ onSend, label = "Message" }: { onSend: (text: string) => void; label?: string }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_LINES * LINE_PX + 16)}px`;
    el.style.overflowY = el.scrollHeight > MAX_LINES * LINE_PX + 16 ? "auto" : "hidden";
  }, [text]);

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onSend(t);
    setText("");
    ref.current?.focus();
  };

  const coarse = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex items-end gap-2"
    >
      <label htmlFor="composer" className="sr-only">
        {label}
      </label>
      <textarea
        id="composer"
        ref={ref}
        rows={1}
        value={text}
        maxLength={5000}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !coarse && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="Write a message…"
        className="min-h-[44px] flex-1 resize-none rounded-xl border border-[#D5DCE6] bg-[#F6F8FB] focus:bg-white px-3 py-2.5 text-sm leading-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Button type="submit" disabled={!text.trim()} className="h-11 shrink-0" aria-label="Send">
        <Send className="h-4 w-4 sm:mr-2" aria-hidden />
        <span className="hidden sm:inline">Send</span>
      </Button>
    </form>
  );
}
