"use client";

import { Bell, Compass, ShieldCheck, Sparkles } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { api, renewSession, type Me } from "@/lib/client-api";
import type { AppNotification } from "@/lib/discover";
import { cn } from "@/lib/utils";

/** Until WebSocket push arrives (C4), the badge refreshes this often and on tab focus. */
const POLL_MS = 30_000;

type Auth = "unknown" | "in" | "out";

/** Asks the badge endpoint; a 401 tries one silent renewal before calling it signed out. */
async function probe(): Promise<number | null> {
  const ask = () => fetch("/api/notifications/unread-count", { credentials: "same-origin" });
  let res = await ask();
  if (res.status === 401 && (await renewSession())) res = await ask();
  if (!res.ok) return null;
  return ((await res.json()) as { count: number }).count;
}

export function HeaderNav() {
  const pathname = usePathname();
  const [auth, setAuth] = useState<Auth>("unknown");
  const [unread, setUnread] = useState(0);
  const [admin, setAdmin] = useState(false);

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

  useEffect(() => {
    if (auth !== "in") return;
    const id = setInterval(() => document.visibilityState === "visible" && refresh(), POLL_MS);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [auth, refresh]);

  // Once per sign-in, not per page: only to show the Admin link. Plain fetch, so a hiccup here
  // never sends anyone to /login.
  useEffect(() => {
    if (auth !== "in") return;
    let live = true;
    fetch("/api/auth/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<Me>) : null))
      .then((me) => live && setAdmin(me?.role === "admin"))
      .catch(() => {
        /* no link then */
      });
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
      {admin && (
        <Link
          href="/admin"
          className={buttonVariants({ variant: pathname.startsWith("/admin") ? "secondary" : "ghost", size: "sm" })}
        >
          <ShieldCheck /> <span className="hidden sm:inline">Admin</span>
        </Link>
      )}
      <Link href="/me/edit" className={buttonVariants({ variant: "ghost", size: "sm", className: "hidden sm:inline-flex" })}>
        Profile
      </Link>
      <NotificationBell unread={unread} setUnread={setUnread} />
    </>
  );
}

function NotificationBell({ unread, setUnread }: { unread: number; setUnread: (n: number) => void }) {
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState(false);

  const onOpen = async (open: boolean) => {
    if (!open) return;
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
    <Popover onOpenChange={onOpen}>
      <PopoverTrigger
        className={buttonVariants({ variant: "ghost", size: "icon", className: "relative" })}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      >
        <Bell />
        <AnimatePresence>
          {unread > 0 && (
            <motion.span
              key={unread}
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white"
            >
              {unread > 9 ? "9+" : unread}
            </motion.span>
          )}
        </AnimatePresence>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-3 py-2 text-sm font-semibold">Notifications</div>
        <div className="max-h-96 overflow-y-auto">
          {error && <p className="p-4 text-sm text-muted-foreground">Couldn&apos;t load notifications. Try again.</p>}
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
            <p className="p-6 text-center text-sm text-muted-foreground">No news yet. Go shoot your shot! 🏹</p>
          )}
          {items?.map((n) => <NotificationRow key={n.id} n={n} />)}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function NotificationRow({ n }: { n: AppNotification }) {
  const who = n.actor?.name.split(" ")[0] ?? "Someone";
  const text =
    n.type === "match"
      ? `You and ${who} matched! 💘`
      : n.type === "interest"
        ? `${who} shot their shot at you 🏹`
        : n.type === "ocr_done"
          ? "Your CV has been read."
          : "Something new for you.";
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
        <span className="flex size-9 items-center justify-center rounded-full bg-muted">💌</span>
      )}
      <div className="min-w-0 flex-1">
        <p className="leading-snug">{text}</p>
        <p className="text-xs text-muted-foreground">{timeAgo(n.createdAt)}</p>
      </div>
      {!n.read && <span className="size-2 rounded-full bg-rose-500" aria-label="unread" />}
    </div>
  );
  return n.actor ? <Link href={`/u/${n.actor.id}`}>{body}</Link> : body;
}

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
