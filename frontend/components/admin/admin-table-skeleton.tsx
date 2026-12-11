"use client";

import { useMemo } from "react";
import { ShadcnTable, useShadcnTable, type ST_ColumnDef } from "@/components/ui/shadcn-table";
import { Skeleton } from "@/components/ui/skeleton";
import { ADMIN_TABLE_BASE, ADMIN_VIEW, skeletonRows } from "./use-admin-table";

type Row = { id: string };

/** Loading shape of an admin list: toolbar placeholders, then the table's own skeleton rows. */
export function AdminTableSkeleton({ headers, filters = 1 }: { headers: string[]; filters?: number }) {
  const columns = useMemo<ST_ColumnDef<Row>[]>(
    () => headers.map((header, i) => ({ id: `c${i}`, header, accessorFn: () => "" })),
    [headers],
  );
  const data = useMemo(() => skeletonRows<Row>(8), []);
  const table = useShadcnTable<Row>({
    ...ADMIN_TABLE_BASE,
    columns,
    data,
    enablePagination: false,
    enableBottomToolbar: false,
    enableSorting: false,
    initialState: { viewSettings: ADMIN_VIEW },
    state: { isLoading: true, showSkeletons: true },
    renderTopToolbarCustomActions: () => (
      <div className="flex gap-2">
        {Array.from({ length: filters }, (_, i) => (
          <Skeleton key={i} className="h-7 w-40" />
        ))}
      </div>
    ),
  });
  return (
    <div aria-busy="true" aria-label="Loading">
      <ShadcnTable table={table} />
    </div>
  );
}
