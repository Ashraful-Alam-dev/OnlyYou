"use client";

import { RefreshCw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { MatchDialog } from "@/components/discover/match-dialog";
import { useShoot } from "@/components/discover/use-shoot";
import { MatchCard } from "@/components/match/match-card";
import { Radar } from "@/components/match/radar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError, api, errorText } from "@/lib/client-api";
import type { BestMatch, BestMatchResult } from "@/lib/discover";

/** The radar stays up at least this long, so a fast (or cached) answer doesn't just flash. */
const MIN_RADAR_MS = 2500;

type State =
  | { status: "searching" }
  | { status: "error"; message: string; incomplete: boolean; limited: boolean }
  | { status: "ready"; result: BestMatchResult };

export function BestMatchFinder() {
  const [state, setState] = useState<State>({ status: "searching" });
  const { shoot, match, closeMatch, pending } = useShoot();
  const generation = useRef(0);

  /** Asks the api; the caller has already put the radar up. */
  const run = useCallback((refresh: boolean) => {
    const gen = ++generation.current;
    const wait = new Promise((r) => setTimeout(r, MIN_RADAR_MS));
    Promise.all([api<BestMatchResult>("/match/best", { method: "POST", body: { refresh } }), wait])
      .then(([result]) => gen === generation.current && setState({ status: "ready", result }))
      .catch(async (err) => {
        await wait;
        if (gen !== generation.current) return;
        setState({
          status: "error",
          message: errorText(err),
          incomplete: err instanceof ApiError && err.code === "profile_incomplete",
          limited: err instanceof ApiError && err.status === 429,
        });
      });
  }, []);

  // The first look uses the 30-minute cache: free, and the same list as last time.
  useEffect(() => run(false), [run]);

  const search = (refresh: boolean) => {
    setState({ status: "searching" });
    run(refresh);
  };

  const onShoot = (m: BestMatch) => shoot({ id: m.id, name: m.name, photo: m.photo, blurred: m.photoMode === "blurred" });

  return (
    <div className="space-y-5">
      {state.status === "searching" && <Radar />}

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
          <Alert variant={state.limited ? "default" : "destructive"}>
            <AlertTitle>{state.limited ? "Cupid needs a cha break ☕" : "The radar lost signal"}</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>{state.limited ? `You can run 5 fresh searches an hour. ${state.message}` : state.message}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => search(false)}>
                  <RefreshCw /> {state.limited ? "Show my last results" : "Try again"}
                </Button>
                <Link href="/discover" className={buttonVariants({ size: "sm", variant: "ghost" })}>
                  Browse Discover
                </Link>
              </div>
            </AlertDescription>
          </Alert>
        ))}

      {state.status === "ready" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {state.result.items.length > 0
                ? `Your top ${state.result.items.length}, ${foundWhen(state.result)}.`
                : "No one fits yet."}
              {state.result.mode === "basic" && " We're still reading your profile, so this is a quick match on place, hobbies and age."}
            </p>
            <Button size="sm" variant="outline" onClick={() => search(true)}>
              <Sparkles /> Search again
            </Button>
          </div>

          {state.result.items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-center">
              <span className="text-4xl" aria-hidden>🔭</span>
              <p className="font-medium">The radar came back empty.</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                Widen your age range or location in your profile, or check back once more people from your side of the country join.
              </p>
              <Link href="/me/edit#wants" className={buttonVariants({ size: "sm", variant: "outline", className: "mt-2" })}>
                Edit what I want
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {state.result.items.map((m, i) => (
                <MatchCard key={m.id} item={m} rank={i} onShoot={onShoot} busy={pending.has(m.id)} />
              ))}
            </div>
          )}
        </>
      )}

      <MatchDialog match={match} onClose={closeMatch} />
    </div>
  );
}

function foundWhen(r: BestMatchResult): string {
  if (!r.cached) return "just now";
  const min = Math.max(1, Math.round((Date.now() - new Date(r.computedAt).getTime()) / 60_000));
  return `found ${min} min ago`;
}
