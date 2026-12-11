"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ProfileRing, type RingGroup } from "./profile-ring";

// A sample profile, to show the ring on the landing page. Real numbers come from the API in C2.
const SAMPLE: RingGroup[] = [
  { key: "photos", label: "Photos", score: 15, max: 25 },
  { key: "about", label: "About me", score: 16, max: 20 },
  { key: "wants", label: "What I want", score: 15, max: 25 },
  { key: "identity", label: "Identity + address", score: 15, max: 20 },
  { key: "contact", label: "Contact", score: 5, max: 10 },
];

export function RingDemo() {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-center gap-4">
      <ProfileRing
        groups={SAMPLE}
        label="Rizz level · Main character energy ✨"
        onSelect={(key) => {
          setPicked(key);
          const g = SAMPLE.find((s) => s.key === key)!;
          toast(`${g.label}: ${g.score}/${g.max}`, {
            description: g.score < g.max ? "Tap to finish this part (coming in C2)." : "Done. Look at you go! 💅",
          });
        }}
      />
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
        {SAMPLE.map((g, i) => (
          <li key={g.key} className={picked === g.key ? "font-semibold" : "text-muted-foreground"}>
            <span
              className="mr-1.5 inline-block size-2.5 rounded-full align-middle"
              style={{ background: ["var(--chart-1)", "var(--chart-2)", "oklch(0.72 0.15 60)", "oklch(0.7 0.14 160)", "oklch(0.68 0.14 240)"][i] }}
            />
            {g.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
