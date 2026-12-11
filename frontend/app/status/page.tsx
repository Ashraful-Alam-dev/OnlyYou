import type { Metadata } from "next";
import { Suspense } from "react";
import { HealthSection } from "./health-section";
import { StatusSkeleton } from "./status-skeleton";

export const metadata: Metadata = { title: "System status" };

export default function StatusPage() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">System status</h1>
        <p className="text-muted-foreground">Live check of everything OnlyYou depends on.</p>
      </div>
      {/* The heading is the static shell; the live check streams in (cacheComponents). */}
      <Suspense fallback={<StatusSkeleton />}>
        <HealthSection />
      </Suspense>
    </div>
  );
}
