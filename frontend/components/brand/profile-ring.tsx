"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/utils";

export type RingGroup = { key: string; label: string; score: number; max: number };

// One colour per group, from the theme (chart-* tokens follow light/dark mode).
const COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "oklch(0.72 0.15 60)",
  "oklch(0.7 0.14 160)",
  "oklch(0.68 0.14 240)",
];

/**
 * The profile ring (spec §2): one arc per group, sized by its weight, filled by its score.
 * Arcs animate in; clicking an arc calls onSelect(groupKey) so the page can jump to that section.
 */
export function ProfileRing({
  groups,
  size = 220,
  stroke = 16,
  label,
  onSelect,
  className,
}: {
  groups: RingGroup[];
  size?: number;
  stroke?: number;
  label?: string;
  onSelect?: (key: string) => void;
  className?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const totalMax = groups.reduce((s, g) => s + g.max, 0) || 1;
  const total = Math.round((groups.reduce((s, g) => s + g.score, 0) / totalMax) * 100);
  const gap = 4; // px between arcs

  // Each arc starts where the previous one ended (+ gap); a pure reduce, no mutation during render.
  const arcs = groups.reduce<(RingGroup & { start: number; length: number; filled: number; color: string })[]>(
    (acc, g, i) => {
      const prev = acc[i - 1];
      const start = prev ? prev.start + prev.length + gap : 0;
      const length = (g.max / totalMax) * c - gap;
      const filled = Math.max(0, (g.score / (g.max || 1)) * length);
      return [...acc, { ...g, start, length, filled, color: COLORS[i % COLORS.length] }];
    },
    [],
  );

  return (
    <div className={cn("relative inline-grid place-items-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" role="img" aria-label={`Profile ${total}% complete`}>
        {arcs.map((a, i) => (
          <g
            key={a.key}
            onClick={() => onSelect?.(a.key)}
            className={cn(onSelect && "cursor-pointer")}
          >
            <title>{`${a.label}: ${a.score}/${a.max}`}</title>
            {/* track */}
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="var(--muted)"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${a.length} ${c}`}
              strokeDashoffset={-a.start}
            />
            {/* fill */}
            <motion.circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={a.color}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDashoffset={-a.start}
              // A round cap draws a dot even at length 0, so an empty arc stays invisible.
              initial={{ strokeDasharray: `0 ${c}`, strokeOpacity: 0 }}
              animate={{ strokeDasharray: `${a.filled} ${c}`, strokeOpacity: a.filled > 0 ? 1 : 0 }}
              transition={{ duration: 0.9, delay: 0.15 + i * 0.12, ease: [0.22, 1, 0.36, 1] }}
            />
          </g>
        ))}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center pointer-events-none">
        <div>
          <motion.div
            className={cn("font-bold tabular-nums", size < 140 ? "text-lg" : "text-4xl")}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.4, delay: 0.2 }}
          >
            {total}%
          </motion.div>
          {label && <div className="mt-1 max-w-[9rem] text-xs text-muted-foreground">{label}</div>}
        </div>
      </div>
    </div>
  );
}

/** Same footprint as the ring, for loading.tsx files. */
export function ProfileRingSkeleton({ size = 220 }: { size?: number }) {
  return (
    <div
      className="animate-pulse rounded-full border-[16px] border-muted"
      style={{ width: size, height: size }}
      aria-hidden
    />
  );
}
