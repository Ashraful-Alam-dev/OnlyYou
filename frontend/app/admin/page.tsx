import { formatDistanceToNowStrict } from "date-fns";
import { Ban, Flag, Heart, Trash2, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BarList, DashboardSkeleton, StatTile } from "@/components/admin/stats";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { AdminReport, AdminStats, Page } from "@/lib/admin";
import { serverApi } from "@/lib/session";

export const metadata: Metadata = { title: "Dashboard" };

const REASON: Record<string, string> = {
  fake_profile: "Fake profile",
  harassment: "Harassment",
  inappropriate_photo: "Inappropriate photo",
  spam: "Spam",
  underage: "Underage",
  other: "Other",
};

export default function AdminDashboardPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
      <Suspense fallback={<DashboardSkeleton />}>
        <Stats />
      </Suspense>
    </div>
  );
}

/** Totals, the newest reports and who is on the app. The api caches the numbers for 5 minutes. */
async function Stats() {
  const [s, open] = await Promise.all([
    serverApi<AdminStats>("/admin/stats", "/admin"),
    serverApi<Page<AdminReport>>("/admin/reports?status=open&pageSize=100", "/admin"),
  ]);
  const t = s.totals;
  // One row per reported person, newest report first.
  const people = new Map<string, { who: AdminReport["reported"]; reasons: Set<string>; count: number; last: string }>();
  for (const r of open.items) {
    const p = people.get(r.reported.id) ?? { who: r.reported, reasons: new Set<string>(), count: 0, last: r.createdAt };
    p.reasons.add(REASON[r.reason] ?? r.reason);
    p.count++;
    if (r.createdAt > p.last) p.last = r.createdAt;
    people.set(r.reported.id, p);
  }
  const reported = [...people.values()].sort((a, b) => b.last.localeCompare(a.last)).slice(0, 6);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatTile label="Users" value={t.users} icon={Users} href="/admin/users" />
        <StatTile label="Matched pairs" value={t.matches} icon={Heart} />
        <StatTile label="Open reports" value={t.openReports} icon={Flag} href="/admin/reports" tone="warn" />
        <StatTile label="Suspended" value={t.suspended} icon={Ban} href="/admin/users?status=suspended" tone="warn" />
        <StatTile label="Deleted" value={t.deleted} icon={Trash2} href="/admin/users?status=deleted" />
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Reported profiles</CardTitle>
          <Link href="/admin/reports" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Review
          </Link>
        </CardHeader>
        <CardContent>
          {reported.length === 0 ? (
            <p className="text-sm text-muted-foreground">No open reports.</p>
          ) : (
            <ul className="divide-y">
              {reported.map(({ who, reasons, count, last }) => (
                <li key={who.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <Link href={`/admin/users?q=${encodeURIComponent(who.email)}`} className="font-medium hover:underline">
                    {who.name}
                  </Link>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">
                      {count} {count === 1 ? "report" : "reports"}
                    </span>
                    {[...reasons].map((r) => (
                      <Badge key={r} variant="secondary">
                        {r}
                      </Badge>
                    ))}
                    {who.hidden && <Badge variant="destructive">Hidden</Badge>}
                    {who.status === "suspended" && <Badge variant="destructive">Suspended</Badge>}
                    <span className="text-xs text-muted-foreground">
                      {formatDistanceToNowStrict(new Date(last), { addSuffix: true })}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <BarList title="Gender" rows={s.byGender} />
        <BarList title="Looking for" rows={s.byObjective} />
        <BarList title="University" rows={s.byUniversity} />
        <BarList title="Division" rows={s.byDivision} />
      </div>

      <p className="text-xs text-muted-foreground">
        Updated {formatDistanceToNowStrict(new Date(s.computedAt), { addSuffix: true })}.
      </p>
    </div>
  );
}
