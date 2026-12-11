"use client";

import { useMemo, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";
import { ShadcnTable, useShadcnTable, type ST_ColumnDef } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export type StatusRow = { service: string; role: string; status: "up" | "down" };

/** Dependency status in shadcn-table. `loading` shows the table's own skeleton rows. */
export function StatusTable({ rows, loading = false }: { rows: StatusRow[]; loading?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const columns = useMemo<ST_ColumnDef<StatusRow>[]>(
    () => [
      { accessorKey: "service", header: "Service", size: 160 },
      { accessorKey: "role", header: "What it does for OnlyYou", size: 360 },
      {
        accessorKey: "status",
        header: "Status",
        size: 120,
        Cell: ({ cell }) => {
          const up = cell.getValue<string>() === "up";
          return (
            <Badge variant={up ? "secondary" : "destructive"} className="gap-1.5">
              <span className={`size-2 rounded-full ${up ? "bg-emerald-500 animate-pulse" : "bg-white"}`} />
              {up ? "Up" : "Down"}
            </Badge>
          );
        },
      },
    ],
    [],
  );
  const data = useMemo(() => rows, [rows]);

  const table = useShadcnTable({
    columns,
    data,
    enablePagination: false,
    enableBottomToolbar: false,
    enableColumnActions: false,
    enableRowSelection: false,
    state: { isLoading: loading || pending, showSkeletons: loading || pending },
    renderTopToolbarCustomActions: () => (
      <Button
        variant="outline"
        size="sm"
        disabled={loading || pending}
        onClick={() =>
          startTransition(() => {
            router.refresh();
            toast.success("Checked again", { description: "Fresh from the API, no cache." });
          })
        }
      >
        <RefreshCwIcon className={pending ? "animate-spin" : ""} />
        {pending ? "Checking…" : "Check again"}
      </Button>
    ),
  });

  return <ShadcnTable table={table} />;
}
