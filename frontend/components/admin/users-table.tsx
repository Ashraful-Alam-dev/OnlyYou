"use client";

import { BadgeCheck, Ban, EyeIcon, RotateCcw, SearchIcon, ShieldCheck, Trash2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ShadcnTable, type ST_ColumnDef } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import type { AdminUser } from "@/lib/admin";
import { api, errorText } from "@/lib/client-api";
import { ActionDialog } from "./action-dialog";
import { FilterSelect, HiddenBadge, SUSPEND_DAYS, UserStatusBadge, When } from "./bits";
import { useAdminList, type ListConfig } from "./use-admin-list";
import { sortable, useAdminTable } from "./use-admin-table";

const LIST: ListConfig = { path: "/admin/users", defaultSort: "createdAt", filters: { q: "", status: "all" } };

type Dialog = { kind: "suspend" | "delete"; user: AdminUser } | null;

/** Users list with search, status filter, server paging and sorting, and moderation actions. */
export function UsersTable() {
  const list = useAdminList<AdminUser>(LIST);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [days, setDays] = useState("7");
  /** id of the user whose one-click action (lift, restore, unhide) is running. */
  const [busy, setBusy] = useState<string | null>(null);

  // Search box: typed text, sent to the URL 400 ms after the last key.
  const [q, setQ] = useState(list.filters.q);
  const { setFilter } = list;
  useEffect(() => {
    const t = setTimeout(() => q !== list.filters.q && setFilter("q", q.trim()), 400);
    return () => clearTimeout(t);
  }, [q, list.filters.q, setFilter]);

  /** POST an action, put the answered row in place and toast. */
  const act = async (user: AdminUser, action: string, body: object, done: string) => {
    const next = await api<AdminUser>(`/admin/users/${user.id}/${action}`, { method: "POST", body });
    list.replaceItem((u) => u.id === user.id, next);
    return done;
  };

  const quick = async (user: AdminUser, action: "unsuspend" | "restore" | "unhide", done: string) => {
    setBusy(user.id);
    try {
      toast.success(await act(user, action, {}, done));
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const columns = useMemo<ST_ColumnDef<AdminUser>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Name",
        size: 220,
        ...sortable,
        Cell: ({ row: { original: u } }) => (
          <div className="flex min-w-0 flex-col">
            <span className="flex items-center gap-1 truncate font-medium">
              {u.name}
              {u.verified && <BadgeCheck className="size-3.5 shrink-0 text-sky-500" aria-label="Verified" />}
              {u.role === "admin" && <ShieldCheck className="size-3.5 shrink-0 text-violet-500" aria-label="Admin" />}
            </span>
            <span className="truncate text-xs text-muted-foreground">{u.university ?? "No university"}</span>
          </div>
        ),
      },
      { accessorKey: "email", header: "Email", size: 220, ...sortable },
      {
        accessorKey: "status",
        header: "Status",
        size: 170,
        Cell: ({ row: { original: u } }) => (
          <div className="flex flex-wrap gap-1" title={u.suspendReason ?? undefined}>
            <UserStatusBadge status={u.status} until={u.suspendedUntil} />
            {u.hidden && <HiddenBadge />}
          </div>
        ),
      },
      {
        accessorKey: "completion",
        header: "Profile",
        size: 90,
        Cell: ({ row: { original: u } }) => <span className="tabular-nums">{u.completion}%</span>,
      },
      {
        accessorKey: "openReports",
        header: "Reports",
        size: 100,
        ...sortable,
        Cell: ({ row: { original: u } }) =>
          u.openReports > 0 ? (
            <Badge variant="destructive">{u.openReports} open</Badge>
          ) : (
            <span className="text-muted-foreground">0</span>
          ),
      },
      { accessorKey: "createdAt", header: "Joined", size: 130, ...sortable, Cell: ({ row }) => <When iso={row.original.createdAt} /> },
      { accessorKey: "lastSeenAt", header: "Last seen", size: 130, ...sortable, Cell: ({ row }) => <When iso={row.original.lastSeenAt} /> },
    ],
    [],
  );

  const table = useAdminTable(list, columns, {
    empty: "No one matches. Try another search. 🔍",
    enableRowActions: true,
    positionActionsColumn: "last",
    renderRowActions: ({ row: { original: u } }) => {
      const running = busy === u.id;
      return (
        <div className="flex flex-wrap justify-end gap-1">
          {u.hidden && u.status !== "deleted" && (
            <Button size="xs" variant="outline" disabled={running} onClick={() => quick(u, "unhide", `${u.name} is visible again.`)}>
              {running ? <Spinner /> : <EyeIcon />} Unhide
            </Button>
          )}
          {u.status === "active" && u.role !== "admin" && (
            <Button size="xs" variant="outline" onClick={() => { setDays("7"); setDialog({ kind: "suspend", user: u }); }}>
              <Ban /> Suspend
            </Button>
          )}
          {u.status === "suspended" && (
            <Button size="xs" variant="outline" disabled={running} onClick={() => quick(u, "unsuspend", `${u.name}'s suspension is lifted.`)}>
              {running ? <Spinner /> : <Undo2 />} Lift
            </Button>
          )}
          {u.status !== "deleted" && u.role !== "admin" && (
            <Button size="xs" variant="destructive" onClick={() => setDialog({ kind: "delete", user: u })}>
              <Trash2 /> Delete
            </Button>
          )}
          {u.status === "deleted" && (
            <Button size="xs" variant="outline" disabled={running} onClick={() => quick(u, "restore", `${u.name} is back. Welcome home!`)}>
              {running ? <Spinner /> : <RotateCcw />} Restore
            </Button>
          )}
        </div>
      );
    },
    displayColumnDefOptions: { "st-row-actions": { header: "Actions", size: 230 } },
    renderTopToolbarCustomActions: () => (
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name or email"
            aria-label="Search users"
            className="h-8 w-60 pl-8"
          />
        </div>
        <FilterSelect
          label="Status"
          value={list.filters.status}
          onChange={(v) => list.setFilter("status", v)}
          options={[
            { value: "all", label: "All" },
            { value: "active", label: "Active" },
            { value: "suspended", label: "Suspended" },
            { value: "deleted", label: "Deleted" },
          ]}
        />
      </div>
    ),
  });

  const target = dialog?.user;
  return (
    <>
      <ShadcnTable table={table} />

      <ActionDialog
        key={`suspend-${target?.id}`}
        open={dialog?.kind === "suspend"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Suspend ${target?.name ?? ""}?`}
        description="They are signed out right away and can't use OnlyYou until the suspension ends."
        confirmLabel="Suspend"
        destructive
        reason={{ label: "Reason", placeholder: "e.g. Repeated harassment reports", hint: "Shown to them when they try to sign in." }}
        onConfirm={(reason) =>
          act(target!, "suspend", { reason, days: days ? Number(days) : null }, `${target!.name} is suspended.`)
        }
      >
        <Field>
          <FieldLabel htmlFor="suspend-days">How long</FieldLabel>
          <NativeSelect id="suspend-days" value={days} onChange={(e) => setDays(e.target.value)} className="w-full">
            {SUSPEND_DAYS.map((d) => (
              <NativeSelectOption key={d.value} value={d.value}>
                {d.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      </ActionDialog>

      <ActionDialog
        key={`delete-${target?.id}`}
        open={dialog?.kind === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Delete ${target?.name ?? ""}?`}
        description="A soft delete: the profile disappears at once and can be restored for 30 days."
        confirmLabel="Delete"
        destructive
        reason={{ label: "Reason", placeholder: "e.g. Fake profile" }}
        onConfirm={(reason) => act(target!, "delete", { reason }, `${target!.name} is deleted. Restorable for 30 days.`)}
      />
    </>
  );
}
