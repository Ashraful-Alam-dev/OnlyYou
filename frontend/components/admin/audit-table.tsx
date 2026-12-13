"use client";

import { useMemo } from "react";
import { ShadcnTable, type ST_ColumnDef } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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

/** The action filter matches part of the action name, so a prefix picks a whole group. */
const KINDS = [
  { value: "all", label: "Everything" },
  { value: "admin.", label: "Admin actions" },
  { value: "report.", label: "Reports" },
  { value: "auth.", label: "Logins" },
  { value: "system.", label: "Automatic" },
];

const REASONS: Record<string, string> = {
  fake_profile: "fake profile",
  harassment: "harassment",
  inappropriate_photo: "inappropriate photo",
  spam: "spam",
  underage: "underage",
  other: "other",
};

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);

/** One plain sentence for each kind of log entry, starting with a capital. */
function describe(r: AuditRow): string {
  const s = sentence(r);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function sentence(r: AuditRow): string {
  const who = r.targetName ?? (r.targetType === "user" ? "a removed account" : "it");
  const d = r.data;
  switch (r.action) {
    case "auth.login":
      return "Logged in";
    case "auth.login_failed":
      return d.email ? `Wrong password for ${str(d.email)}` : "Wrong password";
    case "auth.login_suspended":
      return "Tried to log in while suspended";
    case "auth.logout":
      return "Logged out";
    case "auth.logout_all":
      return "Logged out on every device";
    case "auth.password_reset":
      return "Changed their password";
    case "auth.email_verified":
      return "Verified their email";
    case "auth.refresh_reuse":
      return "An old login was reused, so all their logins were ended";
    case "report.created":
      return `Reported ${who}${d.reason ? ` for ${REASONS[str(d.reason)] ?? str(d.reason)}` : ""}`;
    case "shot.sent":
      return `Shot their shot at ${who}`;
    case "match.created":
      return "Matched";
    case "match.ended":
      return "Unmatched";
    case "user.blocked":
      return `Blocked ${who}`;
    case "api.request_failed": {
      const status = num(d.status);
      const what = status >= 500 ? "Server error" : status === 429 ? "Rate limited" : "Refused";
      return `${what} (${status}) on ${r.targetId ?? "a request"}${d.code ? `: ${str(d.code)}` : ""}`;
    }
    case "report.auto_hide":
      return `${who} was hidden after ${num(d.reporters)} reports`;
    case "admin.user_suspend":
      return d.days ? `Suspended ${who} for ${num(d.days)} days` : `Suspended ${who}`;
    case "admin.user_unsuspend":
      return `Lifted ${who}'s suspension`;
    case "admin.user_delete":
      return `Deleted ${who}'s account`;
    case "admin.user_restore":
      return `Restored ${who}'s account`;
    case "admin.user_unhide":
      return `Made ${who} visible again`;
    case "admin.report_dismiss":
      return `Dismissed a report about ${who}`;
    case "admin.report_warn":
      return `Warned ${who} after a report`;
    case "admin.report_suspend":
      return `Suspended ${who} after a report`;
    case "admin.university_add":
      return `Added ${who} as a university`;
    case "admin.university_reject":
      return "Turned down a university request";
    case "system.suspension_lifted":
      return `${who}'s suspension ended`;
    case "system.user_anonymised":
      return `${who}'s deleted account was wiped`;
    case "seed.admin_created":
      return "Admin account created";
    case "seed.admin_credentials_changed":
      return "Admin login changed";
    default:
      return r.action.split(".").pop()!.replace(/_/g, " ");
  }
}

/** The admin's typed reason or note, if there is one. */
const note = (r: AuditRow) => str(r.data.reason && r.action !== "report.created" ? r.data.reason : r.data.note);

/** Who did what, newest first, in plain words. */
export function AuditTable() {
  const list = useAdminList<AuditRow>(LIST);
  const { filters, setFilter } = list;

  const columns = useMemo<ST_ColumnDef<AuditRow>[]>(
    () => [
      { accessorKey: "createdAt", header: "When", size: 130, ...sortable, Cell: ({ row }) => <When iso={row.original.createdAt} /> },
      {
        id: "actor",
        header: "Who",
        size: 180,
        accessorFn: (r) => r.actorName ?? "",
        Cell: ({ row: { original: r } }) =>
          r.actorId || r.actorName ? (
            <span className="flex items-center gap-1.5 truncate">
              {r.actorName ?? "Removed account"} {r.actorRole === "admin" && <Badge variant="secondary">Admin</Badge>}
            </span>
          ) : (
            <span className="text-muted-foreground">Automatic</span>
          ),
      },
      {
        id: "what",
        header: "What happened",
        size: 360,
        accessorFn: (r) => describe(r),
        Cell: ({ row }) => <span className="whitespace-normal">{describe(row.original)}</span>,
      },
      {
        id: "note",
        header: "Note",
        size: 260,
        accessorFn: (r) => note(r),
        Cell: ({ row }) => {
          const n = note(row.original);
          return n ? <span className="line-clamp-2 whitespace-normal text-muted-foreground">{n}</span> : <span className="text-muted-foreground">—</span>;
        },
      },
    ],
    [],
  );

  const table = useAdminTable(list, columns, {
    empty: "Nothing here yet.",
    renderTopToolbarCustomActions: () => (
      <Select value={filters.action || "all"} onValueChange={(v) => setFilter("action", !v || v === "all" ? "" : v)}>
        <SelectTrigger className="h-8 w-44" aria-label="Show">
          <SelectValue>{(v: string) => KINDS.find((k) => k.value === v)?.label ?? "Everything"}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {KINDS.map((k) => (
            <SelectItem key={k.value} value={k.value}>
              {k.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ),
  });

  return <ShadcnTable table={table} />;
}
