"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

const LINES = [
  "Asking the canteen mama who orders cha like you…",
  "Checking who else skips 8 AM classes…",
  "Scanning the library for shy hearts…",
  "Comparing playlists, judging silently…",
  "Consulting Cupid's attendance sheet…",
  "Counting shared hobbies on our fingers…",
  "Measuring the distance in rickshaw fares…",
];

/** Where the blips light up: [x%, y%, delay s]. Fixed, so the page renders the same every time. */
const BLIPS: [number, number, number][] = [
  [30, 28, 0.4], [68, 34, 1.1], [58, 70, 1.7], [24, 62, 2.3], [78, 58, 0.9], [44, 44, 2.0],
];

/**
 * The "searching" screen: a radar sweeping over a little campus map, with rotating funny lines.
 * The caller keeps it up for at least 2.5 s so it never just flashes.
 */
export function Radar() {
  const reduce = useReducedMotion();
  const [line, setLine] = useState(() => Math.floor(Math.random() * LINES.length));

  useEffect(() => {
    const id = setInterval(() => setLine((l) => (l + 1) % LINES.length), 1100);
    return () => clearInterval(id);
  }, []);

  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center gap-6 py-4">
      <div className="relative aspect-square w-full max-w-sm overflow-hidden rounded-full border-2 border-rose-200 bg-rose-50/60 dark:border-rose-900 dark:bg-rose-950/20">
        <CampusMap />
        {[25, 50, 75].map((r) => (
          <div
            key={r}
            aria-hidden
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-rose-300/60 dark:border-rose-800/60"
            style={{ width: `${r}%`, height: `${r}%` }}
          />
        ))}
        <motion.div
          aria-hidden
          className="absolute inset-0 rounded-full"
          style={{ background: "conic-gradient(from 0deg, rgba(244,63,94,0.45), rgba(244,63,94,0) 70deg, transparent 360deg)" }}
          animate={reduce ? undefined : { rotate: 360 }}
          transition={{ repeat: Infinity, duration: 2.4, ease: "linear" }}
        />
        {BLIPS.map(([x, y, delay], i) => (
          <motion.span
            key={i}
            aria-hidden
            className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-rose-500 shadow-[0_0_12px_4px_rgba(244,63,94,0.5)]"
            style={{ left: `${x}%`, top: `${y}%` }}
            initial={{ scale: 0, opacity: 0 }}
            animate={reduce ? { scale: 1, opacity: 0.8 } : { scale: [0, 1.4, 1], opacity: [0, 1, 0] }}
            transition={{ repeat: reduce ? 0 : Infinity, duration: 2.4, delay, repeatDelay: 0 }}
          />
        ))}
        <span aria-hidden className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-3xl">
          💘
        </span>
      </div>
      <div className="h-6 text-center text-sm text-muted-foreground">
        <AnimatePresence mode="wait">
          <motion.p
            key={line}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25 }}
          >
            {LINES[line]}
          </motion.p>
        </AnimatePresence>
      </div>
    </div>
  );
}

/** A doodle of a campus: a field, a few buildings, paths and a pond. Decorative only. */
function CampusMap() {
  return (
    <svg aria-hidden viewBox="0 0 100 100" className="absolute inset-0 size-full text-rose-300/70 dark:text-rose-800/70">
      <g fill="none" stroke="currentColor" strokeWidth="0.6">
        <path d="M0 52 C 25 48, 45 58, 100 50" />
        <path d="M48 0 C 52 30, 44 60, 52 100" />
        <rect x="18" y="18" width="16" height="10" rx="1" />
        <rect x="62" y="20" width="12" height="16" rx="1" />
        <rect x="64" y="64" width="18" height="10" rx="1" />
        <rect x="20" y="66" width="14" height="14" rx="7" />
        <ellipse cx="74" cy="46" rx="6" ry="3" />
      </g>
      <g fill="currentColor" fontSize="3.2" fontFamily="sans-serif" opacity="0.9">
        <text x="19" y="16">Library</text>
        <text x="60" y="18">Canteen</text>
        <text x="64" y="80">Hall</text>
        <text x="21" y="86">Field</text>
      </g>
    </svg>
  );
}
