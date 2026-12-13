import type { Metadata } from "next";
import { Suspense } from "react";
import type { MyProfile } from "@/lib/profile";
import { redirectAdmins, serverApi } from "@/lib/session";
import { SettingsForm } from "./settings-form";
import { SettingsSkeleton } from "./settings-skeleton";

export const metadata: Metadata = { title: "Privacy" };

export default function SettingsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8">
      <Suspense fallback={<SettingsSkeleton />}>
        <Loader />
      </Suspense>
    </div>
  );
}

async function Loader() {
  await redirectAdmins();
  const me = await serverApi<MyProfile>("/me/profile", "/me/settings");
  return (
    <SettingsForm
      initial={me.settings}
      phone={me.phone}
      area={me.area}
      hasSocial={!!(me.whatsapp || me.instagram || me.telegram || me.snapchat)}
    />
  );
}
