"use client";

import { Button } from "@/components/ui/button";
import { FadeIn } from "@/components/motion/fade-in";

/** The error screen of every admin page (error.tsx), same as /status. */
export function AdminError({ retry, what }: { retry: () => void; what: string }) {
  return (
    <FadeIn className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-20 text-center">
      <div className="text-5xl">💔</div>
      <h2 className="text-xl font-semibold">We couldn&apos;t load {what}.</h2>
      <p className="text-muted-foreground">The OnlyYou API didn&apos;t answer. Give it a moment and try again.</p>
      <Button onClick={() => retry()}>Try again</Button>
    </FadeIn>
  );
}
