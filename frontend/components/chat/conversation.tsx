"use client";

import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  Clock,
  Flag,
  HeartCrack,
  MoreVertical,
  RotateCw,
  SendHorizontal,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { ReportDialog } from "@/components/profile/report-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api, errorText, withRetry } from "@/lib/client-api";
import {
  type ChatInfo,
  type ChatMessage,
  type HistoryPage,
  MAX_BODY,
  dayLabel,
} from "@/lib/chat";
import { useRealtime, useSocketEvent } from "@/lib/realtime";
import { cn } from "@/lib/utils";
import { ChatAvatar } from "./chat-avatar";
import { ConnectionDot } from "./chat-list";

// ---------- state ----------

/** A message on screen: confirmed by the server, or still on its way. Keyed by clientId. */
type Item =
  | (ChatMessage & { status: "sent" })
  | {
      status: "sending" | "failed";
      clientId: string;
      matchId: string;
      senderId: string;
      body: string;
      createdAt: string;
      id?: undefined;
      error?: string;
    };

type State = {
  phase: "loading" | "ready" | "error" | "closed";
  error?: string;
  info: ChatInfo | null;
  items: Item[];
  nextBefore: number | null;
  loadingOlder: boolean;
  theirLastReadId: number;
  online: boolean;
  typing: boolean;
};

type Action =
  | { type: "loaded"; info: ChatInfo; page: HistoryPage }
  | { type: "failed-load"; error: string; closed: boolean }
  | { type: "merge"; messages: ChatMessage[] }
  | { type: "older"; page: HistoryPage }
  | { type: "loading-older" }
  | { type: "queue"; item: Item }
  | {
      type: "status";
      clientId: string;
      status: "sending" | "failed";
      error?: string;
    }
  | { type: "their-read"; upToId: number }
  | { type: "presence"; online: boolean }
  | { type: "typing"; typing: boolean }
  | { type: "closed" };

const initial: State = {
  phase: "loading",
  info: null,
  items: [],
  nextBefore: null,
  loadingOlder: false,
  theirLastReadId: 0,
  online: false,
  typing: false,
};

/** Server messages by id; anything not confirmed yet after them, in the order it was written. */
function order(items: Item[]): Item[] {
  const sent = items
    .filter((i) => i.status === "sent")
    .sort((a, b) => a.id! - b.id!);
  return [...sent, ...items.filter((i) => i.status !== "sent")];
}

/** The server copy replaces a pending one with the same clientId; duplicates collapse. */
function merge(items: Item[], incoming: ChatMessage[]): Item[] {
  const byClient = new Map(items.map((i) => [i.clientId, i]));
  for (const m of incoming) byClient.set(m.clientId, { ...m, status: "sent" });
  return order([...byClient.values()]);
}

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case "loaded":
      return {
        ...s,
        phase: "ready",
        info: a.info,
        online: a.info.online,
        theirLastReadId: Math.max(s.theirLastReadId, a.info.theirLastReadId),
        items: merge(s.items, a.page.items),
        nextBefore: s.phase === "ready" ? s.nextBefore : a.page.nextBefore,
      };
    case "failed-load":
      return {
        ...s,
        phase: a.closed ? "closed" : s.phase === "ready" ? s.phase : "error",
        error: a.error,
      };
    case "merge":
      return { ...s, items: merge(s.items, a.messages) };
    case "older":
      return {
        ...s,
        loadingOlder: false,
        items: merge(s.items, a.page.items),
        nextBefore: a.page.nextBefore,
      };
    case "loading-older":
      return { ...s, loadingOlder: true };
    case "queue":
      return {
        ...s,
        items: order([
          ...s.items.filter((i) => i.clientId !== a.item.clientId),
          a.item,
        ]),
      };
    case "status":
      return {
        ...s,
        items: s.items.map((i) =>
          i.clientId === a.clientId && i.status !== "sent"
            ? { ...i, status: a.status, error: a.error }
            : i,
        ),
      };
    case "their-read":
      return { ...s, theirLastReadId: Math.max(s.theirLastReadId, a.upToId) };
    case "presence":
      return { ...s, online: a.online, typing: a.online ? s.typing : false };
    case "typing":
      return { ...s, typing: a.typing };
    case "closed":
      return { ...s, phase: "closed" };
  }
}

const lastServerId = (items: Item[]) =>
  items.reduce((n, i) => (i.status === "sent" && i.id! > n ? i.id! : n), 0);

// ---------- the conversation ----------

export function Conversation({ matchId }: { matchId: string }) {
  const rt = useRealtime();
  const router = useRouter();
  const [s, dispatch] = useReducer(reducer, initial);
  const stateRef = useRef(s);
  useLayoutEffect(() => {
    stateRef.current = s;
  });
  /** Mine vs theirs is decided against the other person, which works before the socket is up. */
  const otherId = s.info?.other.id ?? null;

  // --- loading, and catching up after every reconnect ---
  const loadAll = useCallback(async () => {
    try {
      const [info, page] = await withRetry(() =>
        Promise.all([
          api<ChatInfo>(`/chats/${matchId}`),
          api<HistoryPage>(`/chats/${matchId}/messages?limit=40`),
        ]),
      );
      dispatch({ type: "loaded", info, page });
    } catch (err) {
      dispatch({
        type: "failed-load",
        error: errorText(err),
        closed: err instanceof ApiError && err.status === 404,
      });
    }
  }, [matchId]);

  const catchUp = useCallback(async () => {
    // Everything newer than what we hold, in pages, so nothing sent while offline is lost.
    let after = lastServerId(stateRef.current.items);
    for (let i = 0; i < 20; i++) {
      const page = await api<HistoryPage>(
        `/chats/${matchId}/messages?after=${after}&limit=100`,
      );
      if (page.items.length) dispatch({ type: "merge", messages: page.items });
      if (!page.more) break;
      after = page.items[page.items.length - 1].id;
    }
    const info = await api<ChatInfo>(`/chats/${matchId}`);
    dispatch({ type: "their-read", upToId: info.theirLastReadId });
    dispatch({ type: "presence", online: info.online });
  }, [matchId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // --- sending: optimistic, acked, retried with the same clientId (stored once on the server) ---
  const deliver = useCallback(
    async (clientId: string, body: string) => {
      dispatch({ type: "status", clientId, status: "sending" });
      const ack = await rt.emit<{ message: ChatMessage }>("message:send", {
        matchId,
        clientId,
        body,
      });
      if (ack.ok) {
        dispatch({ type: "merge", messages: [ack.message] });
        return;
      }
      if (ack.code === "offline") return; // stays "sending"; flushed when the socket is ready again
      if (ack.code === "chat_closed") dispatch({ type: "closed" });
      dispatch({
        type: "status",
        clientId,
        status: "failed",
        error: ack.error,
      });
    },
    [matchId, rt],
  );

  const send = useCallback(
    (body: string) => {
      const clientId = crypto.randomUUID();
      dispatch({
        type: "queue",
        item: {
          status: "sending",
          clientId,
          matchId,
          senderId: rt.userId ?? "me",
          body,
          createdAt: new Date().toISOString(),
        },
      });
      void deliver(clientId, body);
    },
    [deliver, matchId, rt.userId],
  );

  // After every (re)connect: fetch what we missed, then resend whatever was waiting.
  useEffect(() => {
    if (rt.status !== "online" || stateRef.current.phase !== "ready") return;
    // Both at once: the list is ordered by server id, so a resend can't land out of order.
    for (const i of stateRef.current.items)
      if (i.status === "sending") void deliver(i.clientId, i.body);
    void catchUp().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt.epoch]);

  // --- live events for this chat ---
  useSocketEvent<ChatMessage>("message:new", (m) => {
    if (m.matchId !== matchId) return;
    dispatch({ type: "merge", messages: [m] });
    if (m.senderId === stateRef.current.info?.other.id)
      dispatch({ type: "typing", typing: false });
  });
  useSocketEvent<{ matchId: string; userId: string; upToId: number }>(
    "message:read",
    (r) => {
      if (r.matchId === matchId && r.userId === stateRef.current.info?.other.id)
        dispatch({ type: "their-read", upToId: r.upToId });
    },
  );
  useSocketEvent<{ userId: string; online: boolean }>("presence", (p) => {
    if (p.userId === stateRef.current.info?.other.id)
      dispatch({ type: "presence", online: p.online });
  });
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useSocketEvent<{ matchId: string; userId: string; typing: boolean }>(
    "typing",
    (t) => {
      if (t.matchId !== matchId || t.userId !== stateRef.current.info?.other.id)
        return;
      dispatch({ type: "typing", typing: t.typing });
      clearTimeout(typingTimer.current);
      // If the "stopped" event never arrives (their tab closed), the dots go away anyway.
      if (t.typing)
        typingTimer.current = setTimeout(
          () => dispatch({ type: "typing", typing: false }),
          6000,
        );
    },
  );
  useEffect(() => () => clearTimeout(typingTimer.current), []);
  useSocketEvent<{ matchId: string }>("match:closed", (c) => {
    if (c.matchId === matchId) dispatch({ type: "closed" });
  });

  // --- read marks: when I can actually see their newest message ---
  const sentRead = useRef(0);
  useEffect(() => {
    const mark = () => {
      if (
        document.visibilityState !== "visible" ||
        stateRef.current.phase !== "ready"
      )
        return;
      const theirs = stateRef.current.items.filter(
        (i) => i.status === "sent" && i.senderId === otherId,
      );
      const upToId = theirs.length ? theirs[theirs.length - 1].id! : 0;
      if (upToId <= sentRead.current) return;
      sentRead.current = upToId;
      if (rt.status === "online")
        void rt.emit("message:read", { matchId, upToId });
      else
        void api(`/chats/${matchId}/read`, {
          method: "POST",
          body: { upToId },
        }).catch(() => (sentRead.current = 0));
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [s.items, s.phase, otherId, matchId, rt]);

  // --- older history ---
  const loadOlder = useCallback(async () => {
    const cur = stateRef.current;
    if (cur.loadingOlder || !cur.nextBefore) return;
    dispatch({ type: "loading-older" });
    try {
      const page = await api<HistoryPage>(
        `/chats/${matchId}/messages?before=${cur.nextBefore}&limit=40`,
      );
      dispatch({ type: "older", page });
    } catch {
      dispatch({
        type: "older",
        page: { items: [], nextBefore: cur.nextBefore, more: false },
      });
    }
  }, [matchId]);

  // --- unmatch / block / report ---
  // null: closed; {}: the person; { message }: one of their messages
  const [reporting, setReporting] = useState<null | {
    message?: { id: number; body: string };
  }>(null);
  const other = s.info?.other;
  const unmatch = async () => {
    if (
      !other ||
      !window.confirm(
        `Unmatch ${other.name}? This chat closes for both of you.`,
      )
    )
      return;
    try {
      await api(`/matches/${matchId}`, { method: "DELETE" });
      toast.success(`You unmatched ${other.name.split(" ")[0]}.`);
      router.replace("/chats");
    } catch (err) {
      toast.error(errorText(err));
    }
  };
  const block = async () => {
    if (
      !other ||
      !window.confirm(
        `Block ${other.name}? You'll hide from each other and this chat ends.`,
      )
    )
      return;
    try {
      await api(`/blocks/${other.id}`, { method: "POST" });
      toast.success(`${other.name} is blocked.`);
      router.replace("/chats");
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  if (s.phase === "loading") return <ConversationSkeleton />;
  if (s.phase === "error" && !s.info) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertCircle className="size-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{s.error}</p>
        <Button variant="outline" size="sm" onClick={() => void loadAll()}>
          <RotateCw /> Try again
        </Button>
      </div>
    );
  }
  if (s.phase === "closed" && !s.info) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <HeartCrack className="size-8 text-muted-foreground" />
        <p className="font-medium">This chat is closed</p>
        <p className="text-sm text-muted-foreground">
          The match ended, or one of you is no longer here.
        </p>
        <Link
          href="/chats"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Back to chats
        </Link>
      </div>
    );
  }

  const info = s.info!;
  const first = info.other.name.split(" ")[0];
  // While we're offline, their presence and typing are stale: show neither until we're back.
  const live = rt.status === "online";
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* header */}
      <div className="flex items-center gap-3 border-b px-3 py-2.5 sm:px-4">
        <Link
          href="/chats"
          className={buttonVariants({
            variant: "ghost",
            size: "icon",
            className: "md:hidden",
          })}
          aria-label="Back to chats"
        >
          <ArrowLeft />
        </Link>
        <Link
          href={`/u/${info.other.id}`}
          className="flex min-w-0 flex-1 items-center gap-3"
        >
          <ChatAvatar person={info.other} online={live && s.online} size={40} />
          <div className="min-w-0">
            <p className="truncate font-semibold leading-tight">
              {info.other.name}
            </p>
            <p
              className={cn(
                "text-xs",
                live && s.typing ? "text-primary" : "text-muted-foreground",
              )}
            >
              {live && s.typing
                ? "typing…"
                : live && s.online
                  ? "Active now"
                  : info.blind
                    ? "Blind date 🙈"
                    : "Matched"}
            </p>
          </div>
        </Link>
        <span className="hidden sm:block">
          <ConnectionDot />
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger
            className={buttonVariants({ variant: "ghost", size: "icon" })}
            aria-label="Chat options"
          >
            <MoreVertical />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem
              onClick={() => router.push(`/u/${info.other.id}`)}
            >
              <UserRound /> View profile
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setReporting({})}>
              <Flag /> Report {first}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={unmatch}>
              <HeartCrack /> Unmatch
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={block}>
              <Ban /> Block
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Messages
        state={live ? s : { ...s, typing: false }}
        otherId={info.other.id}
        first={first}
        onOlder={loadOlder}
        onRetry={(i) => void deliver(i.clientId, i.body)}
        onReport={(i) =>
          i.id && setReporting({ message: { id: i.id, body: i.body } })
        }
      />

      {s.phase === "closed" ? (
        <div className="border-t bg-muted/40 px-4 py-4 text-center text-sm text-muted-foreground">
          <HeartCrack className="mr-1.5 inline size-4" /> This chat is closed.
          You can still read it.
        </div>
      ) : (
        <Composer
          matchId={matchId}
          icebreakers={s.items.length === 0 ? info.icebreakers : []}
          onSend={send}
          offline={rt.status !== "online"}
        />
      )}
      <ReportDialog
        key={reporting?.message?.id ?? "person"}
        user={info.other}
        message={reporting?.message}
        open={reporting !== null}
        onOpenChange={(o) => !o && setReporting(null)}
      />
    </div>
  );
}

// ---------- messages ----------

const GROUP_MS = 5 * 60_000;

function Messages({
  state: s,
  otherId,
  first,
  onOlder,
  onRetry,
  onReport,
}: {
  state: State;
  otherId: string;
  first: string;
  onOlder: () => void;
  onRetry: (i: Item) => void;
  onReport: (i: Item) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [unseen, setUnseen] = useState(0);
  const prev = useRef<{
    first?: string;
    last?: string;
    count: number;
    height: number;
  }>({ count: 0, height: 0 });

  const onScroll = () => {
    const el = box.current!;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (atBottom.current) setUnseen(0);
    if (el.scrollTop < 120) onOlder();
  };

  // Keep the view steady: older messages added on top don't move what you're reading; new ones
  // at the bottom scroll into view if you were at the bottom (or sent them), else a pill counts them.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const items = s.items;
    const p = prev.current;
    const firstKey = items[0]?.clientId;
    const lastKey = items[items.length - 1]?.clientId;
    if (p.count === 0) {
      el.scrollTop = el.scrollHeight;
    } else if (firstKey !== p.first && lastKey === p.last) {
      el.scrollTop += el.scrollHeight - p.height; // history prepended
    } else if (lastKey !== p.last) {
      const last = items[items.length - 1];
      if (
        atBottom.current ||
        last.senderId !== otherId ||
        last.status !== "sent"
      ) {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else {
        setUnseen((n) => n + 1);
      }
    }
    prev.current = {
      first: firstKey,
      last: lastKey,
      count: items.length,
      height: el.scrollHeight,
    };
  }, [s.items, otherId]);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && s.typing && atBottom.current)
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [s.typing]);

  // The last of my messages the other side has read gets "Seen".
  const mine = s.items.filter((i) => i.senderId !== otherId);
  const lastMine = mine[mine.length - 1];
  const seenId = [...mine]
    .reverse()
    .find((i) => i.status === "sent" && i.id! <= s.theirLastReadId)?.clientId;

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={box}
        onScroll={onScroll}
        className="h-full overflow-y-auto px-3 py-4 sm:px-6"
        role="log"
        aria-live="polite"
        aria-label="Messages"
      >
        {s.nextBefore && (
          <div className="flex justify-center pb-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={onOlder}
              disabled={s.loadingOlder}
            >
              {s.loadingOlder ? "Loading…" : "Load earlier messages"}
            </Button>
          </div>
        )}
        {s.items.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <span className="text-5xl">💘</span>
            <p className="font-semibold">You matched with {first}!</p>
            <p className="max-w-xs text-sm text-muted-foreground">
              Break the ice. Pick a question below or say something of your own.
            </p>
          </div>
        )}
        {s.items.map((m, i) => {
          const prevM = s.items[i - 1];
          const nextM = s.items[i + 1];
          const newDay =
            !prevM ||
            new Date(prevM.createdAt).toDateString() !==
              new Date(m.createdAt).toDateString();
          const joinsPrev =
            !newDay &&
            prevM?.senderId === m.senderId &&
            +new Date(m.createdAt) - +new Date(prevM.createdAt) < GROUP_MS;
          const joinsNext =
            nextM?.senderId === m.senderId &&
            new Date(nextM.createdAt).toDateString() ===
              new Date(m.createdAt).toDateString() &&
            +new Date(nextM.createdAt) - +new Date(m.createdAt) < GROUP_MS;
          const isMine = m.senderId !== otherId;
          return (
            <Fragment key={m.clientId}>
              {newDay && (
                <div className="my-4 flex justify-center">
                  <span className="rounded-full bg-muted px-3 py-1 text-[11px] font-medium text-muted-foreground">
                    {dayLabel(m.createdAt)}
                  </span>
                </div>
              )}
              <Bubble
                m={m}
                mine={isMine}
                joinsPrev={joinsPrev}
                joinsNext={joinsNext}
                footer={
                  isMine && m === lastMine ? (
                    m.status === "failed" ? null : m.status === "sending" ? (
                      <span className="flex items-center gap-1">
                        <Clock className="size-3" /> Sending…
                      </span>
                    ) : m.clientId === seenId ? (
                      <span className="flex items-center gap-1 text-primary">
                        <CheckCheck className="size-3.5" /> Seen
                      </span>
                    ) : (
                      <span className="flex items-center gap-1">
                        <Check className="size-3.5" /> Sent
                      </span>
                    )
                  ) : null
                }
                onRetry={() => onRetry(m)}
                onReport={isMine ? undefined : () => onReport(m)}
              />
            </Fragment>
          );
        })}
        <AnimatePresence>
          {s.typing && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-2 flex"
            >
              <span
                className="flex items-center gap-1 rounded-2xl rounded-bl-md bg-muted px-4 py-3"
                aria-label={`${first} is typing`}
              >
                {[0, 1, 2].map((d) => (
                  <motion.span
                    key={d}
                    className="size-1.5 rounded-full bg-muted-foreground"
                    animate={{ y: [0, -3, 0] }}
                    transition={{
                      duration: 0.8,
                      repeat: Infinity,
                      delay: d * 0.15,
                    }}
                  />
                ))}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {unseen > 0 && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            onClick={() =>
              box.current?.scrollTo({
                top: box.current.scrollHeight,
                behavior: "smooth",
              })
            }
            className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-lg"
          >
            <ArrowDown className="size-3.5" /> {unseen} new message
            {unseen > 1 ? "s" : ""}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

function Bubble({
  m,
  mine,
  joinsPrev,
  joinsNext,
  footer,
  onRetry,
  onReport,
}: {
  m: Item;
  mine: boolean;
  joinsPrev: boolean;
  joinsNext: boolean;
  footer: React.ReactNode;
  onRetry: () => void;
  /** their messages only: hover (or tap, on touch screens) shows a report button */
  onReport?: () => void;
}) {
  const time = new Date(m.createdAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  const [actions, setActions] = useState(false);
  return (
    <motion.div
      initial={
        m.status === "sending" ? { opacity: 0, y: 8, scale: 0.98 } : false
      }
      animate={{ opacity: 1, y: 0, scale: 1 }}
      className={cn(
        "flex flex-col",
        mine ? "items-end" : "items-start",
        joinsPrev ? "mt-0.5" : "mt-3",
      )}
    >
      <div
        className={cn(
          "group/bubble flex max-w-[85%] items-center gap-1 sm:max-w-[70%]",
          mine && "justify-end",
        )}
      >
        <div
          title={time}
          onClick={onReport ? () => setActions((a) => !a) : undefined}
          className={cn(
            "min-w-0 whitespace-pre-wrap break-words px-3.5 py-2 text-[15px] leading-snug",
            "rounded-3xl",
            mine
              ? cn(
                  "bg-gradient-to-br from-rose-500 to-pink-500 text-white",
                  joinsPrev && "rounded-tr-md",
                  joinsNext && "rounded-br-md",
                )
              : cn(
                  "bg-muted text-foreground",
                  joinsPrev && "rounded-tl-md",
                  joinsNext && "rounded-bl-md",
                ),
            m.status === "sending" && "opacity-70",
            m.status === "failed" &&
              "bg-none bg-destructive/10 text-foreground ring-1 ring-destructive/40",
          )}
        >
          {m.body}
        </div>
        {onReport && (
          <button
            type="button"
            onClick={() => {
              setActions(false);
              onReport();
            }}
            aria-label="Report this message"
            title="Report this message"
            className={cn(
              "grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-opacity hover:bg-muted hover:text-destructive focus-visible:opacity-100",
              actions
                ? "opacity-100"
                : "opacity-0 group-hover/bubble:opacity-100",
            )}
          >
            <Flag className="size-3.5" />
          </button>
        )}
      </div>
      {m.status === "failed" && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 flex items-center gap-1 text-xs font-medium text-destructive"
        >
          <AlertCircle className="size-3.5" /> {m.error ?? "Not sent."}{" "}
          <span className="underline">Retry</span>
        </button>
      )}
      {!joinsNext && m.status !== "failed" && (
        <div className="mt-1 flex items-center gap-2 px-1 text-[11px] text-muted-foreground">
          <span>{time}</span>
          {footer}
        </div>
      )}
      {joinsNext && footer && (
        <div className="mt-1 px-1 text-[11px] text-muted-foreground">
          {footer}
        </div>
      )}
    </motion.div>
  );
}

// ---------- composer ----------

function Composer({
  matchId,
  icebreakers,
  onSend,
  offline,
}: {
  matchId: string;
  icebreakers: string[];
  onSend: (body: string) => void;
  offline: boolean;
}) {
  const { volatile } = useRealtime();
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const typingSent = useRef(0);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const stopTyping = useCallback(() => {
    clearTimeout(stopTimer.current);
    if (typingSent.current) volatile("typing", { matchId, typing: false });
    typingSent.current = 0;
  }, [matchId, volatile]);
  useEffect(() => stopTyping, [stopTyping]);

  // Grow with the text, up to ~6 lines.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    // A scrollbar only once it's taller than the cap (a one-liner never shows one).
    el.style.overflowY = el.scrollHeight > 160 ? "auto" : "hidden";
  }, [text]);

  const onChange = (v: string) => {
    setText(v.slice(0, MAX_BODY));
    // "typing" at most every 3 s; "stopped" after 4 s of quiet.
    if (v.trim() && Date.now() - typingSent.current > 3000) {
      volatile("typing", { matchId, typing: true });
      typingSent.current = Date.now();
    }
    clearTimeout(stopTimer.current);
    stopTimer.current = setTimeout(stopTyping, 4000);
  };

  const submit = (body = text) => {
    const b = body.trim();
    if (!b) return;
    onSend(b);
    setText("");
    stopTyping();
    ref.current?.focus();
  };

  const left = MAX_BODY - text.length;
  return (
    <div className="border-t bg-background/80 backdrop-blur">
      {icebreakers.length > 0 && (
        <div className="flex gap-2 overflow-x-auto px-3 pt-3 [scrollbar-width:none] sm:px-4">
          {icebreakers.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => submit(q)}
              className="shrink-0 rounded-full border bg-background px-3 py-1.5 text-sm transition-colors hover:border-primary hover:text-primary"
            >
              {q}
            </button>
          ))}
        </div>
      )}
      <form
        className="flex items-end gap-2 p-3 sm:px-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="relative flex-1">
          <textarea
            ref={ref}
            rows={1}
            value={text}
            onChange={(e) => onChange(e.target.value)}
            onBlur={stopTyping}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter is a new line; never while an IME is composing (Bangla input).
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={
              offline ? "Reconnecting… you can still type" : "Message"
            }
            aria-label="Message"
            className="block max-h-40 w-full resize-none rounded-3xl border bg-muted/50 px-4 py-2.5 text-[15px] outline-none transition-colors focus:border-primary focus:bg-background"
          />
          {left < 200 && (
            <span
              className={cn(
                "absolute -top-5 right-3 text-[11px]",
                left < 50 ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {left}
            </span>
          )}
        </div>
        <Button
          type="submit"
          size="icon"
          className="size-11 shrink-0 rounded-full"
          disabled={!text.trim()}
          aria-label="Send"
        >
          <SendHorizontal />
        </Button>
      </form>
    </div>
  );
}

function ConversationSkeleton() {
  return (
    <div className="flex h-full flex-col" aria-busy aria-label="Loading chat">
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <Skeleton className="size-10 rounded-full" />
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-16" />
        </div>
      </div>
      <div className="flex-1 space-y-3 p-6">
        {[60, 40, 70, 30, 55].map((w, i) => (
          <div
            key={i}
            className={cn("flex", i % 2 ? "justify-end" : "justify-start")}
          >
            <Skeleton className="h-9 rounded-3xl" style={{ width: `${w}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}
