"use client";

import { AdminError } from "@/components/admin/admin-error";

export default function UniversitiesError({ retry }: { error: unknown; retry: () => void }) {
  return <AdminError retry={retry} what="the university requests" />;
}
