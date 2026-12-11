import { ProfileRingSkeleton } from "@/components/brand/profile-ring";
import { Skeleton } from "@/components/ui/skeleton";

/** Shaped like the ring card: title, ring, 5 group rows, buttons. */
export function WelcomeSkeleton() {
  return (
    <div className="space-y-6 rounded-xl border p-6" aria-busy aria-label="Loading">
      <div className="flex flex-col items-center gap-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="grid place-items-center">
        <ProfileRingSkeleton size={260} />
      </div>
      <div className="divide-y rounded-lg border">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-3">
            <Skeleton className="size-5 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-48" />
            </div>
            <Skeleton className="h-3 w-8" />
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-8 w-24" />
      </div>
    </div>
  );
}
