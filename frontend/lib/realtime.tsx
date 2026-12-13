"use client";

// One Socket.IO connection per tab, shared by the header (badges) and the chat pages.
//
// How it stays healthy:
// - Every (re)connect asks the api for a fresh single-use ticket (D-011); a 401 renews the session
//   once first. Tickets are never reused, so a reconnect can't fail on an old one.
// - Socket.IO reconnects by itself after a network drop, but NOT after the server refuses the
//   handshake (connect_error from middleware). We handle that: `bad_ticket` / `unavailable` retry
//   with backoff (1 s, 2 s, 4 s … 30 s, plus jitter); `not_allowed` stops for good.
// - `ready` (rooms joined on the server) bumps `epoch`. Anything that shows server state listens to
//   `epoch` and refetches what it may have missed while offline: events are not replayed.
// - Waking a sleeping laptop or going back online reconnects at once instead of waiting.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { renewSession } from "@/lib/client-api";

export type RealtimeStatus = "off" | "connecting" | "online" | "offline" | "blocked";

export type Ack<T = Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: string; code?: string; retryAfter?: number };

type Ctx = {
  status: RealtimeStatus;
  /** Bumps on every `ready`: refetch anything you show. */
  epoch: number;
  /** The signed-in user id once the socket is ready. */
  userId: string | null;
  enable: (on: boolean) => void;
  emit: <T>(event: string, payload: unknown, timeoutMs?: number) => Promise<Ack<T>>;
  /** Fire-and-forget (typing). Dropped while offline. */
  volatile: (event: string, payload: unknown) => void;
  subscribe: (event: string, handler: (data: never) => void) => () => void;
};

const RealtimeContext = createContext<Ctx | null>(null);

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "http://localhost:4100";
const PING_MS = 25_000;
const MAX_BACKOFF_MS = 30_000;

/** A ticket, null (try again later) or "refused" (403: suspended, or an admin; retrying won't help). */
async function fetchTicket(): Promise<string | null | "refused"> {
  const ask = () => fetch("/api/realtime/ticket", { method: "POST", credentials: "same-origin" });
  let res = await ask();
  if (res.status === 401 && (await renewSession())) res = await ask();
  if (res.status === 403) return "refused";
  if (!res.ok) return null;
  return ((await res.json()) as { ticket: string }).ticket;
}

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState<RealtimeStatus>("off");
  const [epoch, setEpoch] = useState(0);
  const [userId, setUserId] = useState<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  /** Handlers by event; attached to whichever socket is current. */
  const handlers = useRef(new Map<string, Set<(data: never) => void>>());

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let refused = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const socket = io(WS_URL, {
      autoConnect: false,
      transports: ["websocket"],
      // Called before every connection attempt, so each one carries a brand-new ticket.
      auth: (cb) => {
        fetchTicket()
          .then((ticket) => {
            refused = ticket === "refused";
            cb({ ticket: refused ? null : ticket });
          })
          .catch(() => cb({ ticket: null }));
      },
      reconnectionDelay: 1000,
      reconnectionDelayMax: MAX_BACKOFF_MS,
      randomizationFactor: 0.5,
      timeout: 15_000,
    });
    socketRef.current = socket;

    // Existing subscribers get attached to the new socket.
    for (const [event, set] of handlers.current) for (const h of set) socket.on(event, h as never);

    const retryLater = () => {
      if (stopped) return;
      clearTimeout(retryTimer);
      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt) * (0.75 + Math.random() * 0.5);
      attempt++;
      retryTimer = setTimeout(() => !stopped && !socket.connected && socket.connect(), delay);
    };

    socket.on("connect", () => setStatus("connecting")); // transport up; rooms not joined yet
    socket.on("ready", (d: { userId: string }) => {
      attempt = 0;
      setUserId(d.userId);
      setStatus("online");
      setEpoch((e) => e + 1);
    });
    socket.on("disconnect", (reason) => {
      if (stopped) return;
      setStatus("offline");
      // "io server disconnect": the server closed it (logout, setup failure). Socket.IO won't
      // reconnect on its own in that case; we do, with a new ticket.
      if (reason === "io server disconnect") retryLater();
    });
    socket.on("connect_error", (err: Error & { data?: { code?: string } }) => {
      if (stopped) return;
      if (err.data?.code === "not_allowed" || refused) {
        setStatus("blocked");
        return;
      }
      setStatus("offline");
      // Middleware refusals don't auto-retry; transport errors do (socket.active stays true).
      if (!socket.active) retryLater();
    });

    const ping = setInterval(() => socket.connected && socket.emit("presence:ping"), PING_MS);
    const wake = () => {
      if (document.visibilityState === "visible" && !socket.connected && !stopped) {
        attempt = 0;
        socket.connect();
      }
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);

    socket.connect();

    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(ping);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [enabled]);

  const enabledRef = useRef(false);
  /** Idempotent: calling it again with the same value changes nothing (no reconnect). */
  const enable = useCallback((on: boolean) => {
    if (enabledRef.current === on) return;
    enabledRef.current = on;
    setEnabled(on);
    setStatus(on ? "connecting" : "off");
    if (!on) setUserId(null);
  }, []);

  const emit = useCallback(async <T,>(event: string, payload: unknown, timeoutMs = 10_000): Promise<Ack<T>> => {
    const s = socketRef.current;
    if (!s?.connected) return { ok: false, error: "You're offline. We'll send it when you're back.", code: "offline" };
    try {
      return (await s.timeout(timeoutMs).emitWithAck(event, payload)) as Ack<T>;
    } catch {
      return { ok: false, error: "No answer from the server. Tap to retry.", code: "timeout" };
    }
  }, []);

  const volatile = useCallback((event: string, payload: unknown) => {
    socketRef.current?.volatile.emit(event, payload);
  }, []);

  const subscribe = useCallback((event: string, handler: (data: never) => void) => {
    let set = handlers.current.get(event);
    if (!set) handlers.current.set(event, (set = new Set()));
    set.add(handler);
    socketRef.current?.on(event, handler as never);
    return () => {
      set!.delete(handler);
      socketRef.current?.off(event, handler as never);
    };
  }, []);

  const value = useMemo(
    () => ({ status, epoch, userId, enable, emit, volatile, subscribe }),
    [status, epoch, userId, enable, emit, volatile, subscribe],
  );
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): Ctx {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error("useRealtime needs <RealtimeProvider>");
  return ctx;
}

/** Listen to one server event while mounted. The latest handler is always used (no stale state). */
export function useSocketEvent<T>(event: string, handler: (data: T) => void) {
  const { subscribe } = useRealtime();
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => subscribe(event, ((d: T) => latest.current(d)) as (data: never) => void), [event, subscribe]);
}
