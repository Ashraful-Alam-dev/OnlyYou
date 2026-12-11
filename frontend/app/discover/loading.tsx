import { CardGridSkeleton } from "@/components/discover/discover-card";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-9 w-80" />
      <CardGridSkeleton />
    </div>
  );
}
