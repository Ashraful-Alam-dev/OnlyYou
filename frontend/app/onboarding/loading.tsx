import { WelcomeSkeleton } from "./welcome-skeleton";

export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10">
      <WelcomeSkeleton />
    </div>
  );
}
