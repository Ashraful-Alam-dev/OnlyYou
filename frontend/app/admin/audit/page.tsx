import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminTableSkeleton } from "@/components/admin/admin-table-skeleton";
import { AuditTable } from "@/components/admin/audit-table";

export const metadata: Metadata = { title: "Activity" };

const HEADERS = ["When", "Who", "What happened", "Note"];

export default function AdminAuditPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Activity</h1>
        <p className="text-muted-foreground">Who did what, newest first.</p>
      </div>
      {/* The list reads the URL (page, sort, filters), so it renders inside Suspense. */}
      <Suspense fallback={<AdminTableSkeleton headers={HEADERS} filters={1} />}>
        <AuditTable />
      </Suspense>
    </div>
  );
}
