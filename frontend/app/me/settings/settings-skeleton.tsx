import { Skeleton } from "@/components/ui/skeleton";

/** Title, then 3 cards of choice tiles. */
export function SettingsSkeleton() {
  return (
    <div className="space-y-6" aria-busy aria-label="Loading">
      <div className="space-y-2">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-4 w-72" />
      </div>
      {[4, 1, 1].map((rows, i) => (
        <div key={i} className="space-y-4 rounded-xl border p-5">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-full max-w-md" />
          {Array.from({ length: rows }, (_, r) => (
            <div key={r} className="grid gap-2 sm:grid-cols-3">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
