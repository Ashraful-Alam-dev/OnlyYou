"use client";

import { motion, useReducedMotion } from "motion/react";

// Fixed positions (not Math.random) so server and client render the same markup.
const HEARTS = [
  { left: "6%", size: 18, delay: 0, duration: 9 },
  { left: "18%", size: 12, delay: 2.5, duration: 11 },
  { left: "31%", size: 22, delay: 5, duration: 10 },
  { left: "47%", size: 14, delay: 1.2, duration: 12 },
  { left: "62%", size: 20, delay: 3.8, duration: 9.5 },
  { left: "76%", size: 12, delay: 0.6, duration: 10.5 },
  { left: "88%", size: 16, delay: 4.4, duration: 11.5 },
];

/** Hearts drifting up behind the hero. Purely decorative; hidden from screen readers. */
export function FloatingHearts() {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {HEARTS.map((h, i) => (
        <motion.span
          key={i}
          className="absolute bottom-0 text-primary/40 select-none"
          style={{ left: h.left, fontSize: h.size }}
          initial={{ y: 40, opacity: 0 }}
          animate={{ y: -520, opacity: [0, 1, 1, 0], x: [0, 12, -10, 6] }}
          transition={{ duration: h.duration, delay: h.delay, repeat: Infinity, ease: "linear" }}
        >
          ♥
        </motion.span>
      ))}
    </div>
  );
}
