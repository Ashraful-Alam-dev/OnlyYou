"use client";

import { MapPin, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CardGridSkeleton, CardSkeleton, DiscoverCard } from "@/components/discover/discover-card";
import { MatchDialog } from "@/components/discover/match-dialog";
import { useShoot } from "@/components/discover/use-shoot";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiError, api, errorText } from "@/lib/client-api";
import type { Card, DiscoverPage, Near } from "@/lib/discover";
import { OBJECTIVES, type Objective } from "@/lib/profile";
import { cn } from "@/lib/utils";

const NEAR_CHIPS: { key: Near; label: string }[] = [
  { key: "district", label: "My district" },
  { key: "division", label: "My division" },
  { key: "university", label: "My university" },
];

type State =
  | { status: "loading" }
  | { status: "error"; message: string; incomplete: boolean }
  | { status: "ready"; items: Card[]; nearYou: Card[]; next: string | null; loadingMore: boolean; moreError: boolean };

export function DiscoverFeed({ initialObjective }: { initialObjective: Objective }) {
  const [objective, setObjective] = useState<Objective>(initialObjective);
  const [near, setNear] = useState<Near | null>(null);
  const [state, setState] = useState<State>({ status: "loading" });
  const [reload, setReload] = useState(0);
  const { shoot, match, closeMatch, pending } = useShoot();
  const sentinel = useRef<HTMLDivElement>(null);
  /** Requests for an old tab must not overwrite the current one. */
  const generation = useRef(0);

  const query = useCallback(
    (cursor?: string | null) => {
      const q = new URLSearchParams({ objective });
      if (near) q.set("near", near);
      if (cursor) q.set("cursor", cursor);
      return api<DiscoverPage>(`/discover?${q}`);
    },
    [objective, near],
  );

  useEffect(() => {
    const gen = ++generation.current;
    query()
      .then((page) => {
        if (gen === generation.current) {
          setState({ status: "ready", items: page.items, nearYou: page.nearYou, next: page.nextCursor, loadingMore: false, moreError: false });
        }
      })
      .catch((err) => {
        if (gen === generation.current) {
          setState({
            status: "error",
            message: errorText(err),
            incomplete: err instanceof ApiError && err.code === "profile_incomplete",
          });
        }
      });
  }, [query, reload]);

  const loadMore = useCallback(() => {
    setState((s) => {
      if (s.status !== "ready" || !s.next || s.loadingMore) return s;
      const gen = generation.current;
      query(s.next)
        .then((page) => {
          if (gen !== generation.current) return;
          setState((cur) => {
            if (cur.status !== "ready") return cur;
            const seen = new Set(cur.items.map((c) => c.id));
            const fresh = page.items.filter((c) => !seen.has(c.id));
            return { ...cur, items: [...cur.items, ...fresh], next: page.nextCursor, loadingMore: false };
          });
        })
        .catch(() => {
          if (gen === generation.current) setState((cur) => (cur.status === "ready" ? { ...cur, loadingMore: false, moreError: true } : cur));
        });
      return { ...s, loadingMore: true, moreError: false };
    });
  }, [query]);

  // Infinite scroll: load the next page when the sentinel comes within 600 px.
  const canLoadMore = state.status === "ready" && Boolean(state.next) && !state.moreError;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !canLoadMore) return;
    const io = new IntersectionObserver((entries) => entries[0]?.isIntersecting && loadMore(), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [canLoadMore, loadMore]);

  /** Every new list (tab, chip, retry) starts from the skeleton. */
  const restart = (change: () => void) => {
    setState({ status: "loading" });
    change();
  };

  const onShoot = (c: Card) => shoot({ id: c.id, name: c.name, photo: c.photo, blurred: c.photoMode === "blurred" });

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={objective} onValueChange={(v) => restart(() => setObjective(v as Objective))}>
          <TabsList>
            {OBJECTIVES.map((o) => (
              <TabsTrigger key={o.key} value={o.key}>
                <span aria-hidden>{o.emoji}</span> {o.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Near me">
          <MapPin className="size-4 text-muted-foreground" aria-hidden />
          {NEAR_CHIPS.map((chip) => (
            <button
              key={chip.key}
              type="button"
              aria-pressed={near === chip.key}
              onClick={() => restart(() => setNear((n) => (n === chip.key ? null : chip.key)))}
              className={cn(
                "rounded-full border px-3 py-1 text-xs transition-colors",
                near === chip.key ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {state.status === "loading" && <CardGridSkeleton />}

      {state.status === "error" &&
        (state.incomplete ? (
          <Alert>
            <AlertTitle>Almost there!</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>{state.message}</p>
              <Link href="/onboarding" className={buttonVariants({ size: "sm" })}>
                Finish my profile
              </Link>
            </AlertDescription>
          </Alert>
        ) : (
          <Alert variant="destructive">
            <AlertTitle>Couldn&apos;t load people</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>{state.message}</p>
              <Button size="sm" variant="outline" onClick={() => restart(() => setReload((r) => r + 1))}>
                <RefreshCw /> Try again
              </Button>
            </AlertDescription>
          </Alert>
        ))}

      {state.status === "ready" && (
        <>
          {state.nearYou.length > 0 && (
            <section aria-labelledby="near-you" className="space-y-2">
              <h2 id="near-you" className="flex items-center gap-1.5 text-sm font-semibold">
                <MapPin className="size-4 text-primary" /> Near you
              </h2>
              <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2">
                {state.nearYou.map((c) => (
                  <div key={c.id} className="w-40 shrink-0 snap-start sm:w-48">
                    <DiscoverCard card={c} onShoot={onShoot} busy={pending.has(c.id)} />
                  </div>
                ))}
              </div>
            </section>
          )}

          {state.items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-center">
              <span className="text-4xl" aria-hidden>📚</span>
              <p className="font-medium">Everyone&apos;s in class. Try another tab.</p>
              <p className="text-sm text-muted-foreground">
                {near ? "Or turn off the Near me filter." : "New people join every day. Check back after the next lecture."}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {state.items.map((c) => (
                <DiscoverCard key={c.id} card={c} onShoot={onShoot} busy={pending.has(c.id)} />
              ))}
              {state.loadingMore && Array.from({ length: 4 }, (_, i) => <CardSkeleton key={`s${i}`} />)}
            </div>
          )}
          <div ref={sentinel} aria-hidden className="h-1" />
          {state.moreError && (
            <div className="text-center">
              <Button variant="outline" size="sm" onClick={loadMore}>
                <RefreshCw /> Load more
              </Button>
            </div>
          )}
          {!state.next && state.items.length > 0 && (
            <p className="py-4 text-center text-sm text-muted-foreground">That&apos;s everyone for now 💫</p>
          )}
        </>
      )}

      <MatchDialog match={match} onClose={closeMatch} />
    </div>
  );
}
