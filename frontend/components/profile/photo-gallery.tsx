"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Image from "next/image";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { Photo } from "@/lib/profile";
import { cn } from "@/lib/utils";

/**
 * The profile's photo stack, like every dating app: tap the right or left side (or swipe, or use
 * the arrow keys) to flip through, segments at the top show where you are. The next photo is
 * preloaded so flipping never shows a blank frame. Blind dates stay blurred (D-029).
 */
export function PhotoGallery({
  photos,
  name,
  blurred,
  className,
  children,
}: {
  photos: Photo[];
  name: string;
  blurred: boolean;
  className?: string;
  /** overlay (name, badges) drawn over the bottom gradient */
  children?: React.ReactNode;
}) {
  const [i, setI] = useState(0);
  const [dir, setDir] = useState(1);
  const touch = useRef<number | null>(null);
  const n = photos.length;
  const go = (to: number) => {
    if (n < 2) return;
    const next = Math.max(0, Math.min(n - 1, to));
    if (next === i) return;
    setDir(next > i ? 1 : -1);
    setI(next);
  };

  // Preload the neighbours.
  useEffect(() => {
    for (const k of [i + 1, i - 1]) {
      const p = photos[k];
      if (p) {
        const img = new window.Image();
        img.src = p.full;
      }
    }
  }, [i, photos]);

  const current = photos[i];
  return (
    <div
      className={cn("group relative overflow-hidden bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
      tabIndex={n > 1 ? 0 : -1}
      role="region"
      aria-roledescription="carousel"
      aria-label={`${name}'s photos`}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(i + 1);
        if (e.key === "ArrowLeft") go(i - 1);
      }}
      onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touch.current === null) return;
        const dx = e.changedTouches[0].clientX - touch.current;
        touch.current = null;
        if (Math.abs(dx) > 40) go(dx < 0 ? i + 1 : i - 1);
      }}
    >
      <AnimatePresence initial={false} custom={dir} mode="popLayout">
        {current ? (
          <motion.div
            key={current.id}
            custom={dir}
            initial={{ opacity: 0, x: dir * 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dir * -40 }}
            transition={{ duration: 0.25 }}
            className="absolute inset-0"
          >
            <Image
              src={current.full}
              alt={`${name}'s photo ${i + 1} of ${n}`}
              fill
              unoptimized
              priority={i === 0}
              sizes="(min-width: 768px) 640px, 100vw"
              draggable={false}
              className={cn("select-none object-cover", blurred && "scale-110 blur-2xl")}
            />
          </motion.div>
        ) : (
          <div className="absolute inset-0 grid place-items-center text-6xl">🙂</div>
        )}
      </AnimatePresence>

      {/* top: progress segments */}
      {n > 1 && (
        <div className="absolute inset-x-3 top-3 z-10 flex gap-1" aria-hidden>
          {photos.map((p, k) => (
            <span key={p.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/35">
              <span className={cn("block h-full rounded-full bg-white transition-all duration-300", k <= i ? "w-full" : "w-0")} />
            </span>
          ))}
        </div>
      )}

      {/* tap zones: left third goes back, the rest goes forward */}
      {n > 1 && (
        <>
          <button type="button" aria-label="Previous photo" disabled={i === 0} onClick={() => go(i - 1)} className="absolute inset-y-0 left-0 z-10 w-1/3 cursor-w-resize disabled:cursor-default" />
          <button type="button" aria-label="Next photo" disabled={i === n - 1} onClick={() => go(i + 1)} className="absolute inset-y-0 right-0 z-10 w-2/3 cursor-e-resize disabled:cursor-default" />
          {/* desktop arrows on hover */}
          <span className="pointer-events-none absolute inset-y-0 left-2 z-10 hidden items-center opacity-0 transition-opacity group-hover:opacity-100 sm:flex">
            {i > 0 && <ChevronLeft className="size-8 rounded-full bg-black/30 p-1 text-white backdrop-blur" />}
          </span>
          <span className="pointer-events-none absolute inset-y-0 right-2 z-10 hidden items-center opacity-0 transition-opacity group-hover:opacity-100 sm:flex">
            {i < n - 1 && <ChevronRight className="size-8 rounded-full bg-black/30 p-1 text-white backdrop-blur" />}
          </span>
        </>
      )}

      {children && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-5 pb-5 pt-24 text-white">
          {children}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        Photo {i + 1} of {n}
      </span>
    </div>
  );
}
