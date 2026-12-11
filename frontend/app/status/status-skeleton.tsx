import { Skeleton } from "@/components/ui/skeleton";
import { StatusTable } from "./status-table";

/** Same shape as the loaded section: a status line, then the table with skeleton rows. */
export function StatusSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading system status">
      <Skeleton className="h-5 w-72" />
      <StatusTable
        loading
        rows={Array.from({ length: 4 }, () => ({ service: "", role: "", status: "up" as const }))}
      />
    </div>
  );
}
