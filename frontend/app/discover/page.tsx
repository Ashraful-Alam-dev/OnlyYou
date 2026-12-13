import type { Metadata } from "next";
import { Suspense } from "react";
import { CardGridSkeleton } from "@/components/discover/discover-card";
import type { MyProfile } from "@/lib/profile";
import { redirectAdmins, serverApi } from "@/lib/session";
import { DiscoverFeed } from "./discover-feed";

export const metadata: Metadata = { title: "Discover" };

export default function DiscoverPage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      <h1 className="mb-4 text-2xl font-bold tracking-tight">Discover</h1>
      <Suspense fallback={<CardGridSkeleton />}>
        <Loader />
      </Suspense>
    </div>
  );
}

async function Loader() {
  await redirectAdmins();
  const me = await serverApi<MyProfile>("/me/profile", "/discover");
  return <DiscoverFeed initialObjective={me.objectives[0] ?? "long_term"} />;
}
