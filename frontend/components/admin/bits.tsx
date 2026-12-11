// Small shared pieces of the admin tables: dates, status badges, filter selects.
import { format, formatDistanceToNowStrict } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { AdminUserStatus, ReportStatus } from "@/lib/admin";

/** "3 days ago" with the exact time on hover; a dash for never. */
export function When({ iso }: { iso: string | null }) {
  if (!iso) return <span className="text-muted-foreground">—</span>;
  const d = new Date(iso);
  return (
    <time dateTime={iso} title={format(d, "d MMM yyyy, h:mm a")} className="whitespace-nowrap">
      {formatDistanceToNowStrict(d, { addSuffix: true })}
    </time>
  );
}

export function UserStatusBadge({ status, until }: { status: AdminUserStatus; until?: string | null }) {
  if (status === "active") return <Badge variant="secondary">Active</Badge>;
  if (status === "deleted") return <Badge variant="destructive">Deleted</Badge>;
  return (
    <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
      Suspended{until ? ` until ${format(new Date(until), "d MMM")}` : ""}
    </Badge>
  );
}

export function ReportStatusBadge({ status }: { status: ReportStatus }) {
  if (status === "open") return <Badge>Open</Badge>;
  if (status === "actioned") return <Badge variant="secondary">Actioned</Badge>;
  return <Badge variant="outline">Dismissed</Badge>;
}

export function HiddenBadge() {
  return (
    <Badge variant="outline" className="border-rose-500/50 text-rose-700 dark:text-rose-400">
      Hidden
    </Badge>
  );
}

/** A labelled native select for a toolbar filter. */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      {label}
      <NativeSelect size="sm" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {options.map((o) => (
          <NativeSelectOption key={o.value} value={o.value}>
            {o.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </label>
  );
}

export const REPORT_STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "actioned", label: "Actioned" },
  { value: "dismissed", label: "Dismissed" },
  { value: "all", label: "All" },
];

/** Suspension lengths; "" = until lifted (days: null). */
export const SUSPEND_DAYS = [
  { value: "1", label: "1 day" },
  { value: "3", label: "3 days" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "", label: "Until lifted" },
];
