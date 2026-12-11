import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { AdminNav } from "@/components/admin/admin-nav";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: { template: "%s · Admin", default: "Admin" } };

/** Admins only: everyone else gets a plain 404, so the section doesn't even admit it exists. */
async function AdminGate({ children }: { children: ReactNode }) {
  const me = await requireUser("/admin");
  if (me.role !== "admin") notFound();
  return children;
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6">
      <AdminNav />
      {/* The nav is the static shell; the role check reads cookies, so it streams (cacheComponents). */}
      <Suspense
        fallback={
          <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-96 w-full rounded-xl" />
          </div>
        }
      >
        <AdminGate>{children}</AdminGate>
      </Suspense>
    </div>
  );
}
