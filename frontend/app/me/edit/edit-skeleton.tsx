import { ProfileRingSkeleton } from "@/components/brand/profile-ring";
import { Skeleton } from "@/components/ui/skeleton";

/** Ring header, photo grid of 5 tiles, then form sections. */
export function EditSkeleton() {
  return (
    <div className="space-y-6" aria-busy aria-label="Loading">
      <div className="flex items-center gap-4">
        <ProfileRingSkeleton size={88} />
        <div className="space-y-2">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-4 w-56" />
        </div>
      </div>
      <div className="space-y-3 rounded-xl border p-5">
        <Skeleton className="h-5 w-24" />
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="aspect-square rounded-lg" />
          ))}
        </div>
      </div>
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="space-y-4 rounded-xl border p-5">
          <Skeleton className="h-5 w-36" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
          </div>
          <Skeleton className="ml-auto h-8 w-20" />
        </div>
      ))}
    </div>
  );
}
