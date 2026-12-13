import type { Metadata } from "next";
import { Suspense } from "react";
import type { ProfileView } from "@/lib/discover";
import { redirectAdmins, serverApi } from "@/lib/session";
import { ProfileCard, ProfileSkeleton } from "./profile-card";

export const metadata: Metadata = { title: "Profile" };

export default function UserPage({ params }: PageProps<"/u/[id]">) {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6">
      <Suspense fallback={<ProfileSkeleton />}>
        <Loader params={params} />
      </Suspense>
    </div>
  );
}

async function Loader({ params }: { params: PageProps<"/u/[id]">["params"] }) {
  await redirectAdmins();
  const { id } = await params;
  // The api answers 404 for a bad id, a hidden or blocked profile alike → not-found page.
  const view = await serverApi<ProfileView>(`/users/${encodeURIComponent(id)}`, `/u/${id}`);
  return <ProfileCard view={view} />;
}
