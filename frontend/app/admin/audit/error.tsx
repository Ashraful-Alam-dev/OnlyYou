"use client";

import { AdminError } from "@/components/admin/admin-error";

export default function AuditError({ retry }: { error: unknown; retry: () => void }) {
  return <AdminError retry={retry} what="the audit log" />;
}
