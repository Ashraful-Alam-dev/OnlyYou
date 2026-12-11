import { serverApi } from "@/lib/session";
import type { MyProfile } from "@/lib/profile";
import { RingWizard } from "./ring-wizard";

export async function Welcome() {
  const me = await serverApi<MyProfile>("/me/profile", "/onboarding");
  return <RingWizard profile={me} />;
}
