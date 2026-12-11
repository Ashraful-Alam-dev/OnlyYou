import { ProfileSkeleton } from "./profile-card";

export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6">
      <ProfileSkeleton />
    </div>
  );
}
