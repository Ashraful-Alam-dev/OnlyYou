"use client";

import { RefreshCwIcon } from "lucide-react";
import { useMemo } from "react";
import {
  useShadcnTable,
  type ST_ColumnDef,
  type ST_RowData,
  type ST_TableOptions,
  type ST_ViewSettingsState,
} from "@/components/ui/shadcn-table";
import { Button } from "@/components/ui/button";
import type { AdminList } from "./use-admin-list";

/** Every admin table: no client-side filtering, sorting or paging, and no column fiddling. */
export const ADMIN_TABLE_BASE = {
  enableColumnFilters: false,
  enableFilters: false,
  enableGlobalFilter: false,
  enableColumnPinning: false,
  enableColumnOrdering: false,
  enableColumnResizing: false,
  enableHiding: false,
  enableGrouping: false,
  enableRowSelection: false,
  enableDensityToggle: false,
  enableFullScreenToggle: false,
  enableViewSettings: false,
  enableTableFooter: false,
  // Only the columns marked `sortable` get a sort menu.
  defaultColumn: { enableSorting: false, enableColumnActions: false },
} as const;

/** Stock view settings, but long cells (details, JSON) wrap instead of being cut off. */
export const ADMIN_VIEW: ST_ViewSettingsState = {
  gridLines: "rows",
  pins: ["columns", "density"],
  rowNumbers: false,
  stickyHeader: false,
  striped: false,
  wrapText: true,
};

/** Spread into a column the api can sort by. */
export const sortable = { enableSorting: true, enableColumnActions: true } as const;

/** Same placeholder shape the skeleton rows use; their values are never read. */
export const skeletonRows = <T,>(n: number) => Array.from({ length: n }, (_, i) => ({ id: `skeleton-${i}` }) as T);

/**
 * shadcn-table in manual (server-side) mode, driven by an `AdminList`: pagination and sorting are
 * controlled `state`, changes go back to the URL through `onPaginationChange` / `onSortingChange`,
 * and `rowCount` (the api's total) sizes the pager. While a page loads the table shows its own
 * skeleton rows and progress bar.
 */
export function useAdminTable<T extends ST_RowData & { id: string | number }>(
  list: AdminList<T>,
  columns: ST_ColumnDef<T>[],
  { empty = "Nothing here. All quiet on the love front. 🌸", ...options }: Partial<ST_TableOptions<T>> & { empty?: string } = {},
) {
  const placeholders = useMemo(() => skeletonRows<T>(Math.min(list.pageSize, 10)), [list.pageSize]);
  const firstLoad = list.loading && list.items.length === 0;
  const pagination = { pageIndex: list.page - 1, pageSize: list.pageSize };
  const sorting = [{ id: list.sort, desc: list.order === "desc" }];

  return useShadcnTable<T>({
    ...ADMIN_TABLE_BASE,
    columns,
    data: firstLoad ? placeholders : list.items,
    getRowId: (row) => String(row.id),
    manualPagination: true,
    manualSorting: true,
    manualFiltering: true,
    rowCount: list.total,
    initialState: { viewSettings: ADMIN_VIEW },
    enableMultiSort: false,
    enableSortingRemoval: false,
    onPaginationChange: (updater) => {
      const next = typeof updater === "function" ? updater(pagination) : updater;
      // A new page size starts again from the first page.
      list.setPaging(next.pageSize !== list.pageSize ? 1 : next.pageIndex + 1, next.pageSize);
    },
    onSortingChange: (updater) => {
      const next = (typeof updater === "function" ? updater(sorting) : updater)[0];
      list.setSort(next?.id ?? list.defaultSort, next ? (next.desc ? "desc" : "asc") : list.defaultOrder);
    },
    stPaginationProps: { rowsPerPageOptions: [10, 20, 50, 100] },
    state: {
      pagination,
      sorting,
      isLoading: list.loading,
      showSkeletons: list.loading,
      showProgressBars: list.loading,
    },
    renderEmptyRowsFallback: () =>
      list.error ? (
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <p className="text-sm text-destructive">{list.error}</p>
          <Button variant="outline" size="sm" onClick={list.reload}>
            <RefreshCwIcon /> Try again
          </Button>
        </div>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">{empty}</p>
      ),
    ...options,
  });
}
