import { getHealth } from "@/lib/api";
import { FadeIn } from "@/components/motion/fade-in";
import { StatusTable, type StatusRow } from "./status-table";

/** Streams in after the static shell; the Suspense fallback shows the skeleton meanwhile. */
export async function HealthSection() {
  const h = await getHealth();
  const rows: StatusRow[] = [
    { service: "PostgreSQL (Neon)", role: "Source of truth: users, matches, chats, reports", status: h.db },
    { service: "pgvector", role: "Best-match semantic search", status: h.pgvector },
    { service: "Redis Cloud", role: "Cache, rate limits, queues, chat fan-out", status: h.redis },
    { service: "Cloudinary", role: "Private photos and PDFs (signed)", status: h.cloudinary },
  ];
  return (
    <FadeIn className="space-y-4">
      <p className="text-sm">
        {h.status === "ok" ? (
          <span className="font-medium text-emerald-600 dark:text-emerald-400">
            All systems go. Cupid is armed and ready. 🏹
          </span>
        ) : (
          <span className="font-medium text-destructive">Something is down. Cupid is on a tea break. ☕</span>
        )}
      </p>
      <StatusTable rows={rows} />
    </FadeIn>
  );
}
