"use client";
// U-10: re-read a screen when the other party may have acted — when the tab regains focus, when a message or
// notification event arrives on the socket, and every 20 s while `active` (e.g. a booking still in progress).
import { useEffect, useRef } from "react";
import { useSocket } from "@/contexts/SocketProvider";

export function useLiveRefresh(refresh: () => void, active = true, everyMs = 20_000) {
  const fn = useRef(refresh);
  fn.current = refresh;
  const { socket } = useSocket();
  useEffect(() => {
    const run = () => {
      if (document.visibilityState === "visible") fn.current();
    };
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", run);
    const t = active ? window.setInterval(run, everyMs) : undefined;
    socket?.on("msg:new", run);
    return () => {
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", run);
      if (t) window.clearInterval(t);
      socket?.off("msg:new", run);
    };
  }, [active, everyMs, socket]);
}
