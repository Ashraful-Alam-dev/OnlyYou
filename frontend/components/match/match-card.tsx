"use client";

import { Heart, MapPin } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { animate, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { type BestMatch, placeLabel } from "@/lib/discover";
import { cn } from "@/lib/utils";

/** The % counts up from 0 when the card lands. */
function CountUp({ to, delay }: { to: number; delay: number }) {
  const reduce = useReducedMotion();
  const [n, setN] = useState(reduce ? to : 0);
  useEffect(() => {
    if (reduce) return;
    const c = animate(0, to, { duration: 1.2, delay, ease: "easeOut", onUpdate: (v) => setN(Math.round(v)) });
    return () => c.stop();
  }, [to, delay, reduce]);
  return <>{n}</>;
}

const ring = (p: number) =>
  p >= 75 ? "text-rose-500" : p >= 60 ? "text-pink-500" : p >= 40 ? "text-amber-500" : "text-muted-foreground";

/** One best-match result: flips in, shows the compatibility %, the verdict and the reasons. */
export function MatchCard({
  item,
  rank,
  onShoot,
  busy,
}: {
  item: BestMatch;
  rank: number;
  onShoot: (item: BestMatch) => Promise<boolean>;
  busy: boolean;
}) {
  const reduce = useReducedMotion();
  const [shot, setShot] = useState(item.shot);
  const delay = rank * 0.12;
  const place = placeLabel(item);

  const fire = async () => {
    if (shot || busy) return;
    setShot(true);
    if (!(await onShoot(item))) setShot(false);
  };

  return (
    <motion.article
      initial={reduce ? { opacity: 0 } : { opacity: 0, rotateY: 90 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, rotateY: 0 }}
      transition={{ duration: 0.5, delay, ease: "easeOut" }}
      style={{ transformPerspective: 900 }}
      className="flex gap-3 overflow-hidden rounded-xl border bg-card p-3 shadow-sm"
    >
      <Link href={`/u/${item.id}`} className="relative block size-24 shrink-0 overflow-hidden rounded-lg sm:size-28">
        <Image
          src={item.photo}
          alt=""
          fill
          unoptimized
          sizes="112px"
          className={cn("object-cover", item.photoMode === "blurred" && "scale-110 blur-lg")}
        />
        {rank === 0 && (
          <span className="absolute left-1 top-1 rounded-full bg-rose-500 px-1.5 text-[10px] font-semibold text-white">#1</span>
        )}
      </Link>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Link href={`/u/${item.id}`} className="font-semibold leading-tight hover:underline">
              {item.name.split(" ")[0]}, {item.age}
            </Link>
            <p className="truncate text-xs text-muted-foreground">
              {[item.university, item.department].filter(Boolean).join(" · ")}
              {place && (
                <span className="ml-1 inline-flex items-center gap-0.5">
                  <MapPin className="size-3" /> {place}
                </span>
              )}
            </p>
          </div>
          <div className={cn("text-right tabular-nums", ring(item.compat))} aria-label={`${item.compat}% compatible`}>
            <span className="text-2xl font-bold">
              <CountUp to={item.compat} delay={delay + 0.3} />
            </span>
            <span className="text-sm font-semibold">%</span>
          </div>
        </div>
        <p className="text-sm font-medium">{item.verdict}</p>
        <div className="flex items-end gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap gap-1">
            {item.reasons.map((r) => (
              <Badge key={r} variant="secondary" className="text-[11px]">
                {r}
              </Badge>
            ))}
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.85 }}
            onClick={fire}
            disabled={shot || busy}
            aria-label={shot ? `You shot your shot at ${item.name}` : `Shoot your shot at ${item.name}`}
            aria-pressed={shot}
            className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-full border transition-colors",
              shot ? "border-rose-500 bg-rose-500 text-white" : "hover:border-rose-400 hover:text-rose-500",
            )}
          >
            <Heart className={cn("size-4", shot && "fill-current")} />
          </motion.button>
        </div>
      </div>
    </motion.article>
  );
}

export function MatchCardSkeleton() {
  return (
    <div className="flex gap-3 rounded-xl border p-3">
      <Skeleton className="size-24 rounded-lg sm:size-28" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-3 w-48" />
        <Skeleton className="h-4 w-40" />
        <div className="flex gap-1">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-24" />
        </div>
      </div>
    </div>
  );
}
