import { AdminTableSkeleton } from "@/components/admin/admin-table-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

const HEADERS = ["University", "Domain", "Asked by", "Status", "Asked", "Actions"];

export default function Loading() {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-72" />
      </div>
      <AdminTableSkeleton headers={HEADERS} filters={1} />
    </div>
  );
}
