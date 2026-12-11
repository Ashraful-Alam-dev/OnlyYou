"use client";

import { motion, useAnimationControls } from "motion/react";
import { useEffect, useRef } from "react";
import { cn } from "cn";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Called once all 6 digits are in. */
  onComplete?: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  /** Change this number to shake the boxes (wrong code). */
  shake?: number;
};

const LENGTH = 6;

/** Six boxes for the email code: auto-advance, backspace goes back, paste fills all. */
export function OtpInput({ value, onChange, onComplete, disabled, invalid, shake = 0 }: Props) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const controls = useAnimationControls();

  useEffect(() => {
    if (shake === 0) return;
    void controls.start({ x: [0, -10, 10, -8, 8, -4, 4, 0], transition: { duration: 0.4 } });
    refs.current[0]?.focus();
  }, [shake, controls]);

  const digits = Array.from({ length: LENGTH }, (_, i) => value[i] ?? "");

  function set(next: string) {
    const clean = next.replace(/\D/g, "").slice(0, LENGTH);
    onChange(clean);
    if (clean.length === LENGTH) onComplete?.(clean);
    refs.current[Math.min(clean.length, LENGTH - 1)]?.focus();
  }

  return (
    <motion.div animate={controls} className="flex justify-center gap-2" role="group" aria-label="6-digit code">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={d}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`Digit ${i + 1}`}
          aria-invalid={invalid || undefined}
          maxLength={LENGTH}
          autoFocus={i === 0}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const typed = e.target.value.replace(/\D/g, "");
            if (!typed) return;
            // Typing into box i replaces from i onwards (a paste fills every box).
            set(value.slice(0, i) + typed);
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace") {
              e.preventDefault();
              set(value.slice(0, d ? i : Math.max(0, i - 1)));
            } else if (e.key === "ArrowLeft") refs.current[i - 1]?.focus();
            else if (e.key === "ArrowRight") refs.current[i + 1]?.focus();
          }}
          className={cn(
            "size-11 rounded-lg border bg-background text-center text-xl font-semibold tabular-nums shadow-xs outline-none transition-colors sm:size-12",
            "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
            d && "border-primary/50",
            invalid && "border-destructive ring-destructive/20",
          )}
        />
      ))}
    </motion.div>
  );
}
