"use client";

import { Heart, MapPin } from "lucide-react";
import Image from "next/image";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { type Card, placeLabel } from "@/lib/discover";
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
}: {
  card: Card;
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
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.3, ease: "easeOut" }}
      className="group relative overflow-hidden rounded-xl border bg-card shadow-sm"
    >
      <div
        role="link"
        tabIndex={0}
        aria-label={`Open ${card.name}'s profile`}
        onClick={onClick}
        onKeyDown={(e) => e.key === "Enter" && open()}
        className="relative block aspect-[4/5] cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Image
          src={card.photo}
          alt=""
          fill
          unoptimized
          sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
          className={cn(
            "object-cover transition-transform duration-500 group-hover:scale-[1.03]",
            card.photoMode === "blurred" && "scale-110 blur-xl",
          )}
          draggable={false}
        />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-3 pt-12 text-white">
          <h3 className="text-base font-semibold leading-tight">
            {card.name.split(" ")[0]}, {card.age}
          </h3>
          <p className="truncate text-xs opacity-90">
            {[card.university, card.department].filter(Boolean).join(" · ")}
          </p>
          {place && (
            <p className="mt-0.5 flex items-center gap-1 text-xs opacity-80">
              <MapPin className="size-3" /> {place}
            </p>
          )}
        </div>
        {card.admirer && !shot && (
          <Badge className="absolute left-2 top-2 bg-rose-500 text-white">Shot at you 👀</Badge>
        )}
        {card.photoMode === "blurred" && (
          <Badge variant="secondary" className="absolute right-2 top-2">🙈 Blind date</Badge>
        )}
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
      <div className="flex items-center gap-2 p-2">
        <div className="flex min-w-0 flex-1 flex-wrap gap-1">
          {card.hobbies.map((h) => (
            <Badge key={h} variant="outline" className="max-w-full truncate text-[11px]">
              {h}
            </Badge>
          ))}
        </div>
        <motion.button
          type="button"
          whileTap={{ scale: 0.85 }}
          onClick={fire}
          disabled={shot || busy}
          aria-label={shot ? `You shot your shot at ${card.name}` : `Shoot your shot at ${card.name}`}
          aria-pressed={shot}
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full border transition-colors",
            shot ? "border-rose-500 bg-rose-500 text-white" : "hover:border-rose-400 hover:text-rose-500",
          )}
        >
          <Heart className={cn("size-4", shot && "fill-current")} />
        </motion.button>
      </div>
    </motion.article>
  );
}

export function CardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Skeleton className="aspect-[4/5] rounded-none" />
      <div className="flex items-center gap-2 p-2">
        <Skeleton className="h-5 w-16" />
        <Skeleton className="h-5 w-12" />
        <Skeleton className="ml-auto size-9 rounded-full" />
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
