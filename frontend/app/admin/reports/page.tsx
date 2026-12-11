import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminTableSkeleton } from "@/components/admin/admin-table-skeleton";
import { ReportsTable } from "@/components/admin/reports-table";

export const metadata: Metadata = { title: "Reports" };

const HEADERS = ["Reported", "Reason", "Details", "Reporter", "Status", "Reported at", "Actions"];

export default function AdminReportsPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Reports</h1>
        <p className="text-muted-foreground">The report queue. Be fair, be kind, be quick.</p>
      </div>
      {/* The list reads the URL (page, sort, filters), so it renders inside Suspense. */}
      <Suspense fallback={<AdminTableSkeleton headers={HEADERS} filters={2} />}>
        <ReportsTable />
      </Suspense>
    </div>
  );
}
