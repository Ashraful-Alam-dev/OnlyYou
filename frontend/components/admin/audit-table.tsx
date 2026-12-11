"use client";

import { useEffect, useMemo, useState } from "react";
import { ShadcnTable, type ST_ColumnDef } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import type { AuditRow } from "@/lib/admin";
import { When } from "./bits";
import { useAdminList, type ListConfig } from "./use-admin-list";
import { sortable, useAdminTable } from "./use-admin-table";

const LIST: ListConfig = {
  path: "/admin/audit",
  defaultSort: "createdAt",
  defaultPageSize: 50,
  filters: { action: "", actorId: "", targetId: "" },
};

const FILTERS = [
  { name: "action", placeholder: "Action, e.g. user.suspend" },
  { name: "actorId", placeholder: "Actor id" },
  { name: "targetId", placeholder: "Target id" },
] as const;

type FilterName = (typeof FILTERS)[number]["name"];

/** JSON on one line, `{}` hidden. */
const compact = (data: Record<string, unknown>) => (Object.keys(data).length ? JSON.stringify(data) : "");

/** Who did what to whom, newest first. Filters are typed text, sent 400 ms after the last key. */
export function AuditTable() {
  const list = useAdminList<AuditRow>(LIST);
  const { filters, setFilter } = list;
  const [draft, setDraft] = useState<Record<FilterName, string>>({
    action: filters.action,
    actorId: filters.actorId,
    targetId: filters.targetId,
  });

  useEffect(() => {
    const t = setTimeout(() => {
      for (const { name } of FILTERS) if (draft[name].trim() !== filters[name]) setFilter(name, draft[name].trim());
    }, 400);
    return () => clearTimeout(t);
  }, [draft, filters, setFilter]);

  const columns = useMemo<ST_ColumnDef<AuditRow>[]>(
    () => [
      { accessorKey: "createdAt", header: "When", size: 130, ...sortable, Cell: ({ row }) => <When iso={row.original.createdAt} /> },
      {
        id: "actor",
        header: "Actor",
        size: 180,
        accessorFn: (r) => r.actorName ?? r.actorId ?? "",
        Cell: ({ row: { original: r } }) =>
          r.actorId ? (
            <div className="flex min-w-0 flex-col">
              <span className="truncate">
                {r.actorName ?? "Unknown"} {r.actorRole === "admin" && <Badge variant="secondary">admin</Badge>}
              </span>
              <span className="truncate font-mono text-xs text-muted-foreground">{r.actorId}</span>
            </div>
          ) : (
            <span className="text-muted-foreground">System</span>
          ),
      },
      {
        accessorKey: "action",
        header: "Action",
        size: 170,
        Cell: ({ row }) => <Badge variant="outline" className="font-mono">{row.original.action}</Badge>,
      },
      {
        id: "target",
        header: "Target",
        size: 200,
        accessorFn: (r) => r.targetId ?? "",
        Cell: ({ row: { original: r } }) =>
          r.targetId ? (
            <div className="flex min-w-0 flex-col">
              <span className="text-xs text-muted-foreground">{r.targetType ?? "target"}</span>
              <span className="truncate font-mono text-xs">{r.targetId}</span>
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "data",
        header: "Data",
        size: 320,
        accessorFn: (r) => compact(r.data),
        Cell: ({ row: { original: r } }) => (
          <code className="line-clamp-2 font-mono text-xs break-all whitespace-normal text-muted-foreground" title={JSON.stringify(r.data, null, 2)}>
            {compact(r.data) || "—"}
          </code>
        ),
      },
      { accessorKey: "ip", header: "IP", size: 120, Cell: ({ row }) => <span className="font-mono text-xs">{row.original.ip ?? "—"}</span> },
    ],
    [],
  );

  const table = useAdminTable(list, columns, {
    empty: "Nothing logged for these filters.",
    renderTopToolbarCustomActions: () => (
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Input
            key={f.name}
            type="search"
            value={draft[f.name]}
            placeholder={f.placeholder}
            aria-label={f.placeholder}
            className="h-8 w-48"
            onChange={(e) => setDraft((d) => ({ ...d, [f.name]: e.target.value }))}
          />
        ))}
      </div>
    ),
  });

  return <ShadcnTable table={table} />;
}
