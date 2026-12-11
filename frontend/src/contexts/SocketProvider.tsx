"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from "react";
import { io, Socket } from "socket.io-client";
import { API_BASE, RAW_API_BASE } from "@/lib/api";
import { AUTH_EVENT } from "@/lib/session";

// Socket.IO lives on the API origin's default namespace ("/"), not under /api (T-023).
const SOCKET_ORIGIN = RAW_API_BASE.replace(/\/api\/?$/, "");

type SocketContextValue = {
  socket: Socket | null;
  unread: number;
  setUnread: (n: number) => void;
};

const SocketContext = createContext<SocketContextValue>({
  socket: null,
  unread: 0,
  setUnread: () => {},
});

export function useSocket() {
  return useContext(SocketContext);
}

export function SocketProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [unread, setUnread] = useState(0);

  // W5 CF-5: reconnect when the user signs in or out (in this tab or another), not only on first load.
  const [authKey, setAuthKey] = useState(0);
  useEffect(() => {
    const bump = () => setAuthKey((k) => k + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key === "rk_token") bump();
    };
    window.addEventListener(AUTH_EVENT, bump);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(AUTH_EVENT, bump);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    const token = localStorage.getItem("rk_token");
    if (!token) {
      setSocket(null);
      setUnread(0);
      return;
    }

    // The server authenticates this token on connect and joins the user's room itself.
    // Single-origin mode (W1-17): SOCKET_ORIGIN is "" and the page's own origin is used
    // (/socket.io is rewritten to the backend by next.config.js).
    const s = SOCKET_ORIGIN ? io(SOCKET_ORIGIN, { auth: { token } }) : io({ auth: { token } });

    // Unread total = direct messages + announcements, read from the server (T-046).
    const loadUnread = async () => {
      try {
        const counts = await Promise.all(
          ["DIRECT", "BROADCAST"].map(async (type) => {
            const res = await fetch(`${API_BASE}/messages/unread-count?type=${type}`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            return res.ok ? Number((await res.json()).unread || 0) : 0;
          })
        );
        setUnread(counts[0] + counts[1]);
      } catch {
        /* keep the current count; the next event or page load retries */
      }
    };

    // After a reconnect, re-read the unread total (events may have been missed while offline).
    s.on("connect", () => {
      void loadUnread();
    });

    // T-046: on any message event, read the real unread total from the server
    // (direct messages and announcements; the caller's own messages are never counted).
    const refresh = () => {
      void loadUnread();
    };
    s.on("msg:new", refresh);
    s.on("msg:broadcast", refresh);
    s.on("msg:read", refresh);

    setSocket(s);

    void loadUnread();

    return () => {
      s.disconnect();
    };
  }, [authKey]);

  return (
    <SocketContext.Provider value={{ socket, unread, setUnread }}>
      {children}
    </SocketContext.Provider>
  );
}