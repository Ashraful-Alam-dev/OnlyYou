import type { Metadata } from "next";
import { Suspense } from "react";
import { Welcome } from "./welcome";
import { WelcomeSkeleton } from "./welcome-skeleton";

export const metadata: Metadata = { title: "Welcome" };

/** Signed-in landing. For now: who you are + sessions. The profile part of C2 turns it into the profile-ring wizard. */
export default function OnboardingPage() {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10">
      <Suspense fallback={<WelcomeSkeleton />}>
        <Welcome />
      </Suspense>
    </div>
  );
}
