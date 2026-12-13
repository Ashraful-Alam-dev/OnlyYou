"use client";

import { BadgeCheck, Camera, Heart, MapPin } from "lucide-react";
import Image from "next/image";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { type Card, placeLabel } from "@/lib/discover";
import { OBJECTIVES, type Objective } from "@/lib/profile";
import { cn } from "@/lib/utils";

/** A click waits this long: a second click inside it is a double click (= shot), not "open". */
const DOUBLE_CLICK_MS = 250;

/**
 * One person. Click opens the profile; double click / double tap or the ❤️ button shoots your shot
 * (system_design §4.4). The heart button is the keyboard and screen-reader path.
 */
export function DiscoverCard({
  card,
  onShoot,
  busy,
  tab,
}: {
  card: Card;
  /** the objective tab it's shown in: only their other objectives get a pill */
  tab?: Objective;
  onShoot: (card: Card) => Promise<boolean>;
  busy: boolean;
}) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [burst, setBurst] = useState(0);
  const [shot, setShot] = useState(card.shot);

  const open = () => router.push(`/u/${card.id}`);
  const fire = async () => {
    if (shot || busy) return;
    setBurst((b) => b + 1);
    setShot(true);
    if (!(await onShoot(card))) setShot(false);
  };
  const onClick = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
      void fire();
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      open();
    }, DOUBLE_CLICK_MS);
  };

  const place = placeLabel(card);
  const others = OBJECTIVES.filter((o) => o.key !== tab && card.objectives.includes(o.key));
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.3, ease: "easeOut" }}
      className="group relative overflow-hidden rounded-2xl bg-muted shadow-sm ring-1 ring-border/60 transition-shadow hover:shadow-xl"
    >
      <div
        role="link"
        tabIndex={0}
        aria-label={`Open ${card.name}'s profile`}
        onClick={onClick}
        onKeyDown={(e) => e.key === "Enter" && open()}
        className="relative block aspect-[3/4] cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Image
          src={card.photo}
          alt=""
          fill
          unoptimized
          sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
          className={cn(
            "object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]",
            card.photoMode === "blurred" && "scale-110 blur-xl",
          )}
          draggable={false}
        />

        {/* top row: who shot at you, what they're here for, how many photos */}
        <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-1">
          {card.admirer && !shot ? (
            <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-semibold text-white shadow">Shot at you 👀</span>
          ) : (
            <span />
          )}
          <div className="flex gap-1">
            {others.map((o) => (
              <span key={o.key} className="rounded-full bg-black/35 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-md" title={`Also open to ${o.label.toLowerCase()}`}>
                {o.emoji}
                <span className="ml-1 hidden sm:inline">{tab ? `${o.label} too` : o.label}</span>
              </span>
            ))}
            {card.photoCount > 1 && (
              <span className="flex items-center gap-0.5 rounded-full bg-black/35 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-md">
                <Camera className="size-3" /> {card.photoCount}
              </span>
            )}
          </div>
        </div>

        {/* bottom: the essentials over a gradient */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-3 pt-16 text-white">
          <h3 className="flex items-center gap-1 text-lg font-bold leading-tight drop-shadow">
            <span className="truncate">{card.name.split(" ")[0]}</span>
            <span className="font-light">{card.age}</span>
            <BadgeCheck className="size-4 shrink-0 fill-sky-500 text-white" aria-label="Verified student" />
          </h3>
          <p className="truncate text-xs text-white/90">{[card.university, card.department].filter(Boolean).join(" · ")}</p>
          {place && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-white/75">
              <MapPin className="size-3" /> {place}
            </p>
          )}
          <div className="mt-2 flex items-end justify-between gap-2">
            <div className="flex min-w-0 flex-wrap gap-1">
              {card.hobbies.slice(0, 2).map((h) => (
                <span key={h} className="max-w-full truncate rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-medium capitalize backdrop-blur-md">
                  {h}
                </span>
              ))}
            </div>
          </div>
        </div>

        <AnimatePresence>
          {burst > 0 && (
            <motion.span
              key={burst}
              aria-hidden
              className="pointer-events-none absolute inset-0 flex items-center justify-center text-7xl"
              initial={{ scale: 0.2, opacity: 0 }}
              animate={{ scale: [0.2, 1.3, 1], opacity: [0, 1, 0] }}
              transition={{ duration: 0.8, times: [0, 0.4, 1] }}
              onAnimationComplete={() => setBurst(0)}
            >
              ❤️
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      {/* the heart floats over the photo, outside the link, so it never opens the profile */}
      <motion.button
        type="button"
        whileTap={{ scale: 0.8 }}
        whileHover={{ scale: 1.08 }}
        onClick={fire}
        disabled={shot || busy}
        aria-label={shot ? `You shot your shot at ${card.name}` : `Shoot your shot at ${card.name}`}
        aria-pressed={shot}
        className={cn(
          "absolute bottom-3 right-3 flex size-11 items-center justify-center rounded-full shadow-lg transition-colors",
          shot ? "bg-gradient-to-br from-rose-500 to-pink-500 text-white" : "bg-white/90 text-rose-500 backdrop-blur hover:bg-white",
        )}
      >
        <Heart className={cn("size-5", shot && "fill-current")} />
      </motion.button>
    </motion.article>
  );
}

export function CardSkeleton() {
  return (
    <div className="relative overflow-hidden rounded-2xl ring-1 ring-border/60">
      <Skeleton className="aspect-[3/4] rounded-none" />
      <div className="absolute inset-x-3 bottom-3 space-y-2">
        <Skeleton className="h-5 w-24 bg-foreground/10" />
        <Skeleton className="h-3 w-32 bg-foreground/10" />
      </div>
    </div>
  );
}

export function CardGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: count }, (_, i) => (
        <CardSkeleton key={i} />
      ))}
    </div>
  );
}
