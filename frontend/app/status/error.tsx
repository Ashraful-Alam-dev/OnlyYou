"use client";

import { Button } from "@/components/ui/button";
import { FadeIn } from "@/components/motion/fade-in";

export default function StatusError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <FadeIn className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-20 text-center">
      <div className="text-5xl">💔</div>
      <h2 className="text-xl font-semibold">We couldn&apos;t reach the OnlyYou API.</h2>
      <p className="text-muted-foreground">Is the API running on port 4100? Start it with npm run start:dev.</p>
      <Button onClick={() => retry()}>Try again</Button>
    </FadeIn>
  );
}
