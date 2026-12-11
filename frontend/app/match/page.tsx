import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/session";
import { BestMatchFinder } from "./best-match-finder";

export const metadata: Metadata = { title: "Find your best match" };

export default function MatchPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="text-2xl font-bold tracking-tight">Find your best match</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        We compare what you want with who they are, and the other way round. Place, hobbies and age count too.
      </p>
      <Suspense fallback={<Skeleton className="mx-auto aspect-square w-full max-w-sm rounded-full" />}>
        <Loader />
      </Suspense>
    </div>
  );
}

async function Loader() {
  await requireUser("/match");
  return <BestMatchFinder />;
}
