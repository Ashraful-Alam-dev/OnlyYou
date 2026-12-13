import type { Metadata } from "next";
import { Suspense } from "react";
import { API_URL } from "@/lib/api";
import type { MyProfile, ProfileOptions } from "@/lib/profile";
import { redirectAdmins, serverApi } from "@/lib/session";
import { EditProfile } from "./edit-profile";
import { EditSkeleton } from "./edit-skeleton";

export const metadata: Metadata = { title: "Edit profile" };

export default function EditPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8">
      <Suspense fallback={<EditSkeleton />}>
        <Loader />
      </Suspense>
    </div>
  );
}

async function Loader() {
  const [profile, options] = await Promise.all([
    redirectAdmins().then(() => serverApi<MyProfile>("/me/profile", "/me/edit")),
    fetch(`${API_URL}/api/profiles/options`, { cache: "no-store" }).then((r) => r.json() as Promise<ProfileOptions>),
  ]);
  return <EditProfile initial={profile} options={options} />;
}
