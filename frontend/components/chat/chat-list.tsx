"use client";

import { MessageCircleHeart, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorText, withRetry } from "@/lib/client-api";
import { type ChatListItem, type ChatMessage, shortTime } from "@/lib/chat";
import { useRealtime, useSocketEvent } from "@/lib/realtime";
import { cn } from "@/lib/utils";
import { ChatAvatar } from "./chat-avatar";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: ChatListItem[] };

/**
 * Every chat, newest activity first. Kept live by the socket: a new message moves its chat to the
 * top at once (from the event itself), then `chats:changed` refetches the truth (unread counts,
 * read marks from another tab). After a reconnect (`epoch`) it refetches everything.
 */
export function ChatList() {
  const pathname = usePathname();
  const activeId = pathname.startsWith("/chats/")
    ? pathname.split("/")[2]
    : null;
  const rt = useRealtime();
  const live = rt.status === "online";
  const [state, setState] = useState<State>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [typing, setTyping] = useState<Record<string, number>>({});
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const load = useCallback(async () => {
    try {
      // A first load that hits a restarting api retries by itself instead of waiting for a reconnect.
      const { items } = await withRetry(() =>
        api<{ items: ChatListItem[] }>("/chats"),
      );
      setState({ status: "ready", items });
    } catch (err) {
      setState((s) =>
        s.status === "ready" ? s : { status: "error", message: errorText(err) },
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, rt.epoch]);

  /** Many events can arrive together (a burst of messages): one refetch for all of them. */
  const refetchSoon = useCallback(() => {
    clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(() => void load(), 400);
  }, [load]);
  useEffect(() => () => clearTimeout(refetchTimer.current), []);

  useSocketEvent<{ matchId: string }>("chats:changed", refetchSoon);

  useSocketEvent<ChatMessage>("message:new", (m) => {
    setState((s) => {
      if (s.status !== "ready") return s;
      const i = s.items.findIndex((c) => c.matchId === m.matchId);
      if (i === -1) return s;
      const mine = m.senderId === rt.userId;
      const open =
        m.matchId === activeId && document.visibilityState === "visible";
      const updated: ChatListItem = {
        ...s.items[i],
        lastMessage: {
          id: m.id,
          body: m.body,
          senderId: m.senderId,
          createdAt: m.createdAt,
        },
        unread: mine || open ? s.items[i].unread : s.items[i].unread + 1,
      };
      return {
        status: "ready",
        items: [updated, ...s.items.filter((_, j) => j !== i)],
      };
    });
    setTyping((t) => ({ ...t, [m.matchId]: 0 }));
  });

  useSocketEvent<{ userId: string; online: boolean }>("presence", (p) => {
    setState((s) =>
      s.status === "ready"
        ? {
            ...s,
            items: s.items.map((c) =>
              c.other.id === p.userId ? { ...c, online: p.online } : c,
            ),
          }
        : s,
    );
  });

  useSocketEvent<{ matchId: string; typing: boolean }>("typing", (t) => {
    setTyping((m) => ({ ...m, [t.matchId]: t.typing ? Date.now() : 0 }));
  });
  // "typing…" fades by itself if the stop event never comes (tab closed mid-word).
  useEffect(() => {
    const id = setInterval(() => {
      setTyping((m) => {
        const now = Date.now();
        const stale = Object.entries(m).some(([, t]) => t && now - t > 6000);
        return stale
          ? Object.fromEntries(
              Object.entries(m).map(([k, t]) => [
                k,
                t && now - t > 6000 ? 0 : t,
              ]),
            )
          : m;
      });
    }, 2000);
    return () => clearInterval(id);
  }, []);

  const items = useMemo(() => {
    if (state.status !== "ready") return [];
    const q = query.trim().toLowerCase();
    return q
      ? state.items.filter((c) => c.other.name.toLowerCase().includes(q))
      : state.items;
  }, [state, query]);

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 border-b p-4">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold tracking-tight">Chats</h1>
          <ConnectionDot />
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search matches"
            aria-label="Search matches"
            className="h-9 rounded-full pl-8"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {state.status === "loading" && <ListSkeleton />}
        {state.status === "error" && (
          <div className="space-y-2 p-6 text-center text-sm">
            <p className="text-muted-foreground">{state.message}</p>
            <button
              type="button"
              className="font-medium text-primary underline-offset-4 hover:underline"
              onClick={() => void load()}
            >
              Try again
            </button>
          </div>
        )}
        {state.status === "ready" && state.items.length === 0 && (
          <div className="flex flex-col items-center gap-3 p-8 text-center">
            <MessageCircleHeart className="size-10 text-primary" />
            <p className="font-medium">No matches yet</p>
            <p className="text-sm text-muted-foreground">
              When you and someone both shoot your shot, you can chat here.
            </p>
            <Link
              href="/discover"
              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              Go to Discover
            </Link>
          </div>
        )}
        {state.status === "ready" &&
          state.items.length > 0 &&
          items.length === 0 && (
            <p className="p-6 text-center text-sm text-muted-foreground">
              Nobody called “{query}”.
            </p>
          )}
        <ul>
          <AnimatePresence initial={false}>
            {items.map((c) => (
              <motion.li
                key={c.matchId}
                layout="position"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                {/* offline: presence and typing are stale, so show neither until the socket is back */}
                <Row
                  chat={c}
                  active={c.matchId === activeId}
                  typing={live && Boolean(typing[c.matchId])}
                  online={live && c.online}
                  me={rt.userId}
                />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </div>
    </div>
  );
}

function Row({
  chat: c,
  active,
  typing,
  online,
  me,
}: {
  chat: ChatListItem;
  active: boolean;
  typing: boolean;
  online: boolean;
  me: string | null;
}) {
  const unread = c.unread > 0 && !active;
  const first = c.other.name.split(" ")[0];
  const preview = typing ? (
    <span className="text-primary">typing…</span>
  ) : c.lastMessage ? (
    <>
      {c.lastMessage.senderId === me && (
        <span className="text-muted-foreground">You: </span>
      )}
      {c.lastMessage.body}
    </>
  ) : (
    <span className="text-primary">New match! Say hi to {first} 👋</span>
  );
  return (
    <Link
      href={`/chats/${c.matchId}`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60",
        active && "bg-muted",
      )}
    >
      <ChatAvatar person={c.other} online={online} size={48} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p
            className={cn("truncate", unread ? "font-semibold" : "font-medium")}
          >
            {c.other.name}
          </p>
          <span
            className={cn(
              "shrink-0 text-xs",
              unread ? "font-semibold text-primary" : "text-muted-foreground",
            )}
          >
            {shortTime(c.lastMessage?.createdAt ?? c.matchedAt)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p
            className={cn(
              "truncate text-sm",
              unread ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {preview}
          </p>
          {unread && (
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
              {c.unread > 99 ? "99+" : c.unread}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

/** Green when live, amber while (re)connecting. Tells the user why things may lag. */
export function ConnectionDot() {
  const { status } = useRealtime();
  const label =
    status === "online"
      ? "Live"
      : status === "blocked"
        ? "Chat unavailable"
        : status === "off"
          ? ""
          : "Connecting…";
  if (!label) return null;
  return (
    <span
      className="flex items-center gap-1.5 text-xs text-muted-foreground"
      role="status"
    >
      <span
        className={cn(
          "size-2 rounded-full",
          status === "online"
            ? "bg-emerald-500"
            : status === "blocked"
              ? "bg-destructive"
              : "animate-pulse bg-amber-500",
        )}
      />
      {label}
    </span>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-1 p-2" aria-busy aria-label="Loading chats">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-2 py-2.5">
          <Skeleton className="size-12 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-3 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}
