import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminTableSkeleton } from "@/components/admin/admin-table-skeleton";
import { UniversityRequestsTable } from "@/components/admin/university-requests-table";

export const metadata: Metadata = { title: "University requests" };

const HEADERS = ["University", "Domain", "Asked by", "Status", "Asked", "Actions"];

export default function AdminUniversitiesPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">University requests</h1>
        <p className="text-muted-foreground">Students asking for their university to join OnlyYou.</p>
      </div>
      {/* The list reads the URL (page, sort, filters), so it renders inside Suspense. */}
      <Suspense fallback={<AdminTableSkeleton headers={HEADERS} filters={1} />}>
        <UniversityRequestsTable />
      </Suspense>
    </div>
  );
}
