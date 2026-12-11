import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminTableSkeleton } from "@/components/admin/admin-table-skeleton";
import { AuditTable } from "@/components/admin/audit-table";

export const metadata: Metadata = { title: "Audit log" };

const HEADERS = ["When", "Actor", "Action", "Target", "Data", "IP"];

export default function AdminAuditPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Audit log</h1>
        <p className="text-muted-foreground">Every admin and security action, newest first.</p>
      </div>
      {/* The list reads the URL (page, sort, filters), so it renders inside Suspense. */}
      <Suspense fallback={<AdminTableSkeleton headers={HEADERS} filters={3} />}>
        <AuditTable />
      </Suspense>
    </div>
  );
}
