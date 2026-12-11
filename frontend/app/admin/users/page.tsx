import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminTableSkeleton } from "@/components/admin/admin-table-skeleton";
import { UsersTable } from "@/components/admin/users-table";

export const metadata: Metadata = { title: "Users" };

const HEADERS = ["Name", "Email", "Status", "Profile", "Reports", "Joined", "Last seen", "Actions"];

export default function AdminUsersPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Users</h1>
        <p className="text-muted-foreground">Search, suspend, delete and restore accounts.</p>
      </div>
      {/* The list reads the URL (page, sort, filters), so it renders inside Suspense. */}
      <Suspense fallback={<AdminTableSkeleton headers={HEADERS} filters={2} />}>
        <UsersTable />
      </Suspense>
    </div>
  );
}
