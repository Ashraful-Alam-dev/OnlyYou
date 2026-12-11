"use client";

import { AdminError } from "@/components/admin/admin-error";

export default function ReportsError({ retry }: { error: unknown; retry: () => void }) {
  return <AdminError retry={retry} what="the reports" />;
}
