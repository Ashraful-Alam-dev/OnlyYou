// Dashboard pieces, plain server components: tiles, horizontal bar lists and a 30-day bar chart
// made of divs (no chart library).
import { format, parseISO } from "date-fns";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { AdminStats, Count } from "@/lib/admin";
import { cn } from "@/lib/utils";

const nf = new Intl.NumberFormat("en-US");

export function StatTile({
  label,
  value,
  icon: Icon,
  href,
  tone,
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  href?: string;
  tone?: "warn";
}) {
  const body = (
    <Card size="sm" className={cn("h-full transition-colors", href && "hover:bg-muted/50")}>
      <CardContent className="flex items-center gap-3">
        <div
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary",
            tone === "warn" && value > 0 && "bg-amber-500/15 text-amber-600 dark:text-amber-400",
          )}
        >
          <Icon className="size-4" />
        </div>
        <div className="min-w-0">
          <div className="text-2xl font-bold tabular-nums">{nf.format(value)}</div>
          <div className="truncate text-xs text-muted-foreground">{label}</div>
        </div>
      </CardContent>
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

/** One horizontal bar per row, widths relative to the biggest count. */
export function BarList({ title, rows, empty = "No data yet." }: { title: string; rows: Count[]; empty?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const total = rows.reduce((s, r) => s + r.count, 0);
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="space-y-1.5">
            {rows.map((r) => (
              <li key={r.key} className="relative flex items-center justify-between gap-2 px-2 py-1 text-sm">
                <div
                  aria-hidden
                  className="absolute inset-y-0 left-0 rounded-md bg-primary/15"
                  style={{ width: `${(r.count / max) * 100}%` }}
                />
                <span className="relative truncate">{r.label}</span>
                <span className="relative shrink-0 text-xs text-muted-foreground tabular-nums">
                  {nf.format(r.count)}
                  {total > 0 && ` · ${Math.round((r.count / total) * 100)}%`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

type DayKey = "matches" | "signups";

/** 30 vertical bars for one metric; hover a bar for its day and count. */
function DayBars({ days, metric, label, color }: { days: AdminStats["perDay"]; metric: DayKey; label: string; color: string }) {
  const max = Math.max(1, ...days.map((d) => d[metric]));
  const total = days.reduce((s, d) => s + d[metric], 0);
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{nf.format(total)} in 30 days</span>
      </div>
      <div className="flex h-24 items-end gap-0.5" role="img" aria-label={`${label} per day, last 30 days`}>
        {days.map((d) => (
          <div
            key={d.day}
            title={`${format(parseISO(d.day), "d MMM")}: ${nf.format(d[metric])}`}
            className={cn("min-h-px flex-1 rounded-t-sm opacity-80 transition-opacity hover:opacity-100", color)}
            style={{ height: `${(d[metric] / max) * 100}%` }}
          />
        ))}
      </div>
      {days.length > 0 && (
        <div className="flex justify-between text-[10px] text-muted-foreground">
          <span>{format(parseISO(days[0].day), "d MMM")}</span>
          <span>{format(parseISO(days[days.length - 1].day), "d MMM")}</span>
        </div>
      )}
    </div>
  );
}

export function PerDayChart({ days }: { days: AdminStats["perDay"] }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Last 30 days</CardTitle>
        <CardDescription>Pairs and signups per day (Dhaka time).</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-3">
        <DayBars days={days} metric="matches" label="New pairs 💞" color="bg-rose-500" />
        <DayBars days={days} metric="signups" label="Signups ✨" color="bg-emerald-500" />
      </CardContent>
    </Card>
  );
}

/** Same shape as the loaded dashboard. */
export function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 9 }, (_, i) => (
          <Skeleton key={i} className="h-[74px] rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-52 rounded-xl" />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-64 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
