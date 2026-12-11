import { formatDistanceToNowStrict } from "date-fns";
import { Ban, Building2, Flag, Heart, Trash2, UserCheck, Users, Zap } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { BarList, DashboardSkeleton, PerDayChart, StatTile } from "@/components/admin/stats";
import type { AdminStats } from "@/lib/admin";
import { serverApi } from "@/lib/session";

export const metadata: Metadata = { title: "Dashboard" };

export default function AdminDashboardPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
        <p className="text-muted-foreground">How OnlyYou is doing, at a glance.</p>
      </div>
      <Suspense fallback={<DashboardSkeleton />}>
        <Stats />
      </Suspense>
    </div>
  );
}

/** Streams in after the heading; the api caches these numbers for 5 minutes. */
async function Stats() {
  const s = await serverApi<AdminStats>("/admin/stats", "/admin");
  const t = s.totals;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <StatTile label="Users" value={t.users} icon={Users} href="/admin/users" />
        <StatTile label="Verified" value={t.verified} icon={UserCheck} />
        <StatTile label="Active in 7 days" value={t.active7d} icon={Zap} />
        <StatTile label="Suspended" value={t.suspended} icon={Ban} href="/admin/users?status=suspended" tone="warn" />
        <StatTile label="Deleted" value={t.deleted} icon={Trash2} href="/admin/users?status=deleted" />
        <StatTile label="Pairs" value={t.matches} icon={Heart} />
        <StatTile label="Open reports" value={t.openReports} icon={Flag} href="/admin/reports" tone="warn" />
        <StatTile
          label="University requests"
          value={t.openUniversityRequests}
          icon={Building2}
          href="/admin/universities"
          tone="warn"
        />
      </div>

      <PerDayChart days={s.perDay} />

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <BarList title="By university" rows={s.byUniversity} />
        <BarList title="By division" rows={s.byDivision} />
        <BarList title="Top districts" rows={s.byDistrict} />
        <BarList title="By gender" rows={s.byGender} />
        <BarList title="Looking for" rows={s.byObjective} />
      </div>

      <p className="text-xs text-muted-foreground">
        Numbers from {formatDistanceToNowStrict(new Date(s.computedAt), { addSuffix: true })}, refreshed every 5 minutes.
      </p>
    </div>
  );
}
