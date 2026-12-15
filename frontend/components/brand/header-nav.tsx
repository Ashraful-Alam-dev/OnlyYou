"use client";

import { Bell, Compass, LogOut, MessageCircle, Settings, Sparkles, UserRound } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { api, renewSession, type Me } from "@/lib/client-api";
import { useRealtime, useSocketEvent } from "@/lib/realtime";
import type { AppNotification } from "@/lib/discover";
import { cn } from "@/lib/utils";

/**
 * Badges update by WebSocket push (notification:new, chats:changed). Only while the socket is down
 * do they fall back to polling this often (and on tab focus).
 */
const POLL_MS = 30_000;

type Auth = "unknown" | "in" | "out";

/** Asks the badge endpoint; a 401 tries one silent renewal before calling it signed out. */
async function probe(): Promise<number | null> {
  const ask = () => fetch("/api/notifications/unread-count", { credentials: "same-origin" });
  let res = await ask();
  if (res.status === 401 && (await renewSession())) res = await ask();
  // Only a 401 that renewing can't fix means "signed out". A 5xx (api restarting, Neon blip)
  // must not log anyone out in the UI: that would also switch the socket off for good.
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`unread-count ${res.status}`);
  return ((await res.json()) as { count: number }).count;
}

/** Admins get their own small header: just log out (the admin pages have their own tabs). */
function AdminLinks() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function logout() {
    setPending(true);
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }
  return (
    <>
      <Button variant="ghost" size="sm" onClick={logout} disabled={pending}>
        <LogOut /> <span className="hidden sm:inline">Log out</span>
      </Button>
    </>
  );
}

export function HeaderNav() {
  const pathname = usePathname();
  const [auth, setAuth] = useState<Auth>("unknown");
  const [unread, setUnread] = useState(0);
  // null until /auth/me answers, so an admin never sees the member links flash first.
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [chatUnread, setChatUnread] = useState(0);
  const rt = useRealtime();
  const { enable } = rt;

  // The socket runs only for signed-in members (admins don't chat).
  useEffect(() => {
    enable(auth === "in" && admin === false);
  }, [auth, admin, enable]);

  const refreshChats = useCallback(() => {
    fetch("/api/chats/unread-count", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<{ count: number }>) : null))
      .then((d) => d && setChatUnread(d.count))
      .catch(() => undefined);
  }, []);

  const refresh = useCallback(() => {
    probe()
      .then((count) => {
        setAuth(count === null ? "out" : "in");
        if (count !== null) setUnread(count);
      })
      .catch(() => {
        /* offline: keep what we show */
      });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh, pathname]);

  // Pushes from the server; `epoch` bumps after every (re)connect, so anything missed while
  // offline is fetched once the socket is back.
  useSocketEvent("notification:new", refresh);
  useSocketEvent("chats:changed", refreshChats);
  useEffect(() => {
    if (auth === "in" && admin === false) refreshChats();
  }, [auth, admin, rt.epoch, pathname, refreshChats]);

  useEffect(() => {
    if (auth !== "in" || rt.status === "online") return;
    const tick = () => {
      refresh();
      if (admin === false) refreshChats();
    };
    const id = setInterval(() => document.visibilityState === "visible" && tick(), POLL_MS);
    const onFocus = () => tick();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [auth, admin, rt.status, refresh, refreshChats]);

  // Once per sign-in, not per page: only to show the Admin link. Plain fetch, so a hiccup here
  // never sends anyone to /login.
  useEffect(() => {
    if (auth !== "in") return;
    let live = true;
    fetch("/api/auth/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<Me>) : null))
      .then((me) => live && setAdmin(me?.role === "admin"))
      .catch(() => live && setAdmin(false));
    return () => {
      live = false;
    };
  }, [auth]);

  if (auth === "unknown") return <Skeleton className="h-8 w-28" />;
  if (auth === "out") {
    return (
      <>
        <Link href="/login" className={buttonVariants({ variant: "ghost", size: "sm" })}>
          Log in
        </Link>
        <Link href="/signup" className={buttonVariants({ size: "sm" })}>
          Sign up
        </Link>
      </>
    );
  }
  if (admin === null) return <Skeleton className="h-8 w-28" />;
  if (admin) return <AdminLinks />;
  return (
    <>
      <Link
        href="/discover"
        className={buttonVariants({ variant: pathname === "/discover" ? "secondary" : "ghost", size: "sm" })}
      >
        <Compass /> <span className="hidden sm:inline">Discover</span>
      </Link>
      <Link
        href="/match"
        className={buttonVariants({ variant: pathname === "/match" ? "secondary" : "ghost", size: "sm" })}
      >
        <Sparkles /> <span className="hidden sm:inline">Best match</span>
      </Link>
      <Link
        href="/chats"
        aria-label={chatUnread ? `Chats, ${chatUnread} unread` : "Chats"}
        className={buttonVariants({ variant: pathname.startsWith("/chats") ? "secondary" : "ghost", size: "sm", className: "relative" })}
      >
        <MessageCircle /> <span className="hidden sm:inline">Chats</span>
        <Badge count={chatUnread} />
      </Link>
      <NotificationBell unread={unread} setUnread={setUnread} />
      <ProfileMenu active={pathname.startsWith("/me")} />
    </>
  );
}

/** The profile icon: edit profile, settings and log out. */
function ProfileMenu({ active }: { active: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function logout() {
    setPending(true);
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={buttonVariants({ variant: active ? "secondary" : "ghost", size: "icon", className: "rounded-full" })}
        aria-label="Your profile"
      >
        <UserRound />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onClick={() => router.push("/me/edit")}>
          <UserRound /> Edit profile
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => router.push("/me/settings")}>
          <Settings /> Settings
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={pending} onClick={logout}>
          <LogOut /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NotificationBell({ unread, setUnread }: { unread: number; setUnread: (n: number) => void }) {
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);

  const onOpen = async (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setError(false);
    try {
      const page = await api<{ items: AppNotification[] }>("/notifications?limit=20");
      setItems(page.items);
      if (page.items.some((n) => !n.read)) {
        const { count } = await api<{ count: number }>("/notifications/read", { method: "POST", body: {} });
        setUnread(count);
      }
    } catch {
      setError(true);
    }
  };

  return (
    <Popover open={open} onOpenChange={onOpen}>
      <PopoverTrigger
        className={buttonVariants({ variant: "ghost", size: "icon", className: "relative" })}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      >
        <Bell />
        <Badge count={unread} />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-3 py-2 text-sm font-semibold">Notifications</div>
        <div className="max-h-96 overflow-y-auto">
          {error && <p className="p-4 text-sm text-muted-foreground">Couldn&apos;t load notifications.</p>}
          {!error && items === null && (
            <div className="space-y-3 p-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton className="size-9 rounded-full" />
                  <Skeleton className="h-4 flex-1" />
                </div>
              ))}
            </div>
          )}
          {!error && items?.length === 0 && (
            <p className="p-6 text-center text-sm text-muted-foreground">No notifications yet.</p>
          )}
          {items?.map((n) => <NotificationRow key={n.id} n={n} onNavigate={() => setOpen(false)} />)}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The little red count on a header icon; pops when it changes. */
function Badge({ count }: { count: number }) {
  return (
    <AnimatePresence>
      {count > 0 && (
        <motion.span
          key={count}
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          exit={{ scale: 0 }}
          className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white"
        >
          {count > 9 ? "9+" : count}
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/** Only links inside the app: "/discover" yes, "//evil.com" or "https://…" no. */
function internalLink(v: unknown): string | null {
  return typeof v === "string" && v.startsWith("/") && !v.startsWith("//") ? v : null;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** What a notification says and where a click on it goes. */
function describe(n: AppNotification): { text: string; href: string | null; emoji: string } {
  const who = n.actor?.name.split(" ")[0] ?? "Someone";
  const d = n.data ?? {};
  const count = typeof d.count === "number" ? d.count : 0;
  const link = internalLink(d.link);
  switch (n.type) {
    case "match": {
      // A match opens its chat.
      const matchId = typeof d.matchId === "string" ? d.matchId : null;
      return { text: `You and ${who} matched.`, href: matchId ? `/chats/${matchId}` : n.actor ? `/u/${n.actor.id}` : null, emoji: "💞" };
    }
    case "interest":
      return { text: `${who} shot their shot at you.`, href: n.actor ? `/u/${n.actor.id}` : "/discover", emoji: "💌" };
    case "ocr_done":
      return { text: "Your CV is ready to review.", href: "/me/edit", emoji: "📄" };
    case "system":
      switch (d.kind) {
        case "missing_partners":
          return {
            text:
              count > 0
                ? `You're missing some cool partners: ${count} new ${plural(count, "person", "people")} joined since your last visit. Let's visit!`
                : "You're missing some cool partners. Let's visit Discover!",
            href: link ?? "/discover",
            emoji: "✨",
          };
        case "pending_admirers":
          return {
            text: `${count || "Someone"} ${plural(count, "person is", "people are")} waiting for your answer. Go see who shot their shot!`,
            href: link ?? "/discover",
            emoji: "💘",
          };
        case "complete_profile":
          return {
            text: `Your profile is ${count}% done. Finish it to show up on Discover.`,
            href: link ?? "/me/edit",
            emoji: "📝",
          };
        case "suspension_lifted":
          return { text: "Welcome back! Your suspension has ended. Let's see who's new.", href: link ?? "/discover", emoji: "👋" };
        case "warning":
          return { text: `A moderator warned you${typeof d.note === "string" && d.note ? `: ${d.note}` : "."}`, href: link, emoji: "⚠️" };
        case "auto_hide":
          return { text: `${who} was hidden after several reports.`, href: link ?? "/admin/reports", emoji: "🚩" };
      }
      return { text: "New notification.", href: link, emoji: "🔔" };
    default:
      return { text: "New notification.", href: link ?? (n.actor ? `/u/${n.actor.id}` : null), emoji: "🔔" };
  }
}

function NotificationRow({ n, onNavigate }: { n: AppNotification; onNavigate: () => void }) {
  const { text, href, emoji } = describe(n);
  const body = (
    <div className={cn("flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted", !n.read && "bg-rose-50/60 dark:bg-rose-950/20")}>
      {n.actor?.photo ? (
        <Image
          src={n.actor.photo}
          alt=""
          width={36}
          height={36}
          unoptimized
          className={cn("size-9 rounded-full object-cover", n.actor.photoMode === "blurred" && "blur-[3px]")}
        />
      ) : (
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">{emoji}</span>
      )}
      <div className="min-w-0 flex-1">
        <p className="leading-snug">{text}</p>
        <p className="text-xs text-muted-foreground">{timeAgo(n.createdAt)}</p>
      </div>
      {!n.read && <span className="size-2 shrink-0 rounded-full bg-rose-500" aria-label="unread" />}
    </div>
  );
  return href ? (
    <Link href={href} onClick={onNavigate}>
      {body}
    </Link>
  ) : (
    body
  );
}

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
