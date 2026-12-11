"use client";

import { Gavel, MessageSquareQuote } from "lucide-react";
import { useMemo, useState } from "react";
import { ShadcnTable, type ST_ColumnDef } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { AdminReport, ReportReason } from "@/lib/admin";
import { api } from "@/lib/client-api";
import { ActionDialog } from "./action-dialog";
import { FilterSelect, HiddenBadge, REPORT_STATUS_OPTIONS, ReportStatusBadge, SUSPEND_DAYS, UserStatusBadge, When } from "./bits";
import { useAdminList, type ListConfig } from "./use-admin-list";
import { sortable, useAdminTable } from "./use-admin-table";

const LIST: ListConfig = { path: "/admin/reports", defaultSort: "createdAt", filters: { status: "open", reason: "" } };

const REASONS: Record<ReportReason, string> = {
  fake_profile: "Fake profile",
  harassment: "Harassment",
  inappropriate_photo: "Inappropriate photo",
  spam: "Spam",
  underage: "Underage",
  other: "Other",
};

type Resolution = "dismiss" | "warn" | "suspend";

const RESOLUTIONS: { value: Resolution; label: string; done: string }[] = [
  { value: "dismiss", label: "Dismiss", done: "Report dismissed." },
  { value: "warn", label: "Warn", done: "Warning sent." },
  { value: "suspend", label: "Suspend", done: "Reported user suspended." },
];

/** The report queue: newest open reports first, resolve with dismiss / warn / suspend. */
export function ReportsTable() {
  const list = useAdminList<AdminReport>(LIST);
  const [resolving, setResolving] = useState<AdminReport | null>(null);
  const [action, setAction] = useState<Resolution>("dismiss");
  const [days, setDays] = useState("7");

  const columns = useMemo<ST_ColumnDef<AdminReport>[]>(
    () => [
      {
        id: "reported",
        header: "Reported",
        size: 220,
        accessorFn: (r) => r.reported.name,
        Cell: ({ row: { original: r } }) => (
          <div className="flex min-w-0 flex-col gap-1">
            <span className="truncate font-medium">{r.reported.name}</span>
            <span className="truncate text-xs text-muted-foreground">{r.reported.email}</span>
            <div className="flex flex-wrap gap-1">
              <UserStatusBadge status={r.reported.status} />
              {r.reported.hidden && <HiddenBadge />}
              {r.recentReporters > 1 && (
                <Badge variant="destructive" title="Distinct open reporters in the last 24 h">
                  {r.recentReporters} reporters / 24 h
                </Badge>
              )}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "reason",
        header: "Reason",
        size: 150,
        Cell: ({ row: { original: r } }) => <Badge variant="outline">{REASONS[r.reason]}</Badge>,
      },
      {
        accessorKey: "details",
        header: "Details",
        size: 300,
        Cell: ({ row: { original: r } }) => (
          <div className="flex min-w-0 flex-col gap-1.5 whitespace-normal">
            {r.details ? <p className="line-clamp-3 text-sm">{r.details}</p> : <span className="text-muted-foreground">No details</span>}
            {r.messageCopy && (
              <blockquote className="flex gap-1.5 rounded-md bg-muted px-2 py-1 text-xs" title="Copy of the reported message">
                <MessageSquareQuote className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <span className="line-clamp-3">{r.messageCopy}</span>
              </blockquote>
            )}
          </div>
        ),
      },
      {
        id: "reporter",
        header: "Reporter",
        size: 150,
        accessorFn: (r) => r.reporter.name,
      },
      {
        accessorKey: "status",
        header: "Status",
        size: 160,
        Cell: ({ row: { original: r } }) => (
          <div className="flex flex-col gap-1 whitespace-normal">
            <ReportStatusBadge status={r.status} />
            {r.resolution && <span className="text-xs text-muted-foreground">{r.resolution}</span>}
          </div>
        ),
      },
      { accessorKey: "createdAt", header: "Reported at", size: 130, ...sortable, Cell: ({ row }) => <When iso={row.original.createdAt} /> },
    ],
    [],
  );

  const table = useAdminTable(list, columns, {
    empty: "No reports here. Everyone is behaving. 😇",
    enableRowActions: true,
    renderRowActions: ({ row: { original: r } }) =>
      r.status === "open" ? (
        <Button
          size="xs"
          onClick={() => {
            setAction("dismiss");
            setDays("7");
            setResolving(r);
          }}
        >
          <Gavel /> Resolve
        </Button>
      ) : (
        <span className="text-xs text-muted-foreground">
          <When iso={r.reviewedAt} />
        </span>
      ),
    displayColumnDefOptions: { "st-row-actions": { header: "Actions", size: 120 } },
    renderTopToolbarCustomActions: () => (
      <div className="flex flex-wrap items-center gap-3">
        <FilterSelect label="Status" value={list.filters.status} onChange={(v) => list.setFilter("status", v)} options={REPORT_STATUS_OPTIONS} />
        <FilterSelect
          label="Reason"
          value={list.filters.reason}
          onChange={(v) => list.setFilter("reason", v)}
          options={[{ value: "", label: "Any reason" }, ...Object.entries(REASONS).map(([value, label]) => ({ value, label }))]}
        />
      </div>
    ),
  });

  const chosen = RESOLUTIONS.find((r) => r.value === action)!;
  return (
    <>
      <ShadcnTable table={table} />
      <ActionDialog
        key={resolving?.id ?? "none"}
        open={resolving !== null}
        onOpenChange={(o) => !o && setResolving(null)}
        title={`Resolve report on ${resolving?.reported.name ?? ""}`}
        description={resolving ? `${REASONS[resolving.reason]}, reported by ${resolving.reporter.name}.` : undefined}
        confirmLabel={chosen.label}
        destructive={action === "suspend"}
        reason={{ label: "Note", placeholder: "What you decided and why", hint: "Kept in the audit log." }}
        onConfirm={async (note) => {
          const next = await api<AdminReport>(`/admin/reports/${resolving!.id}/resolve`, {
            method: "POST",
            body: { action, note, ...(action === "suspend" ? { days: days ? Number(days) : null } : {}) },
          });
          list.replaceItem((r) => r.id === next.id, next);
          return chosen.done;
        }}
      >
        <Tabs value={action} onValueChange={(v) => setAction(v as Resolution)}>
          <TabsList className="w-full">
            {RESOLUTIONS.map((r) => (
              <TabsTrigger key={r.value} value={r.value}>
                {r.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {action === "suspend" && (
          <Field>
            <FieldLabel htmlFor="resolve-days">Suspend for</FieldLabel>
            <NativeSelect id="resolve-days" value={days} onChange={(e) => setDays(e.target.value)} className="w-full">
              {SUSPEND_DAYS.map(({ value, label }) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
      </ActionDialog>
    </>
  );
}
