import { Skeleton } from "@/components/ui/skeleton";
import { StatusSkeleton } from "./status-skeleton";

export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-10">
      <div className="space-y-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-80" />
      </div>
      <StatusSkeleton />
    </div>
  );
}
