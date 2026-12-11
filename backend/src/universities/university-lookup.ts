import { and, arrayOverlaps, eq } from 'drizzle-orm';
import { domainCandidates } from '../common/email-domain';
import type { Db } from '../db/client';
import { universities } from '../db/schema';

export type UniversityMatch = { slug: string; name: string; shortName: string; domain: string };

/**
 * The university an email belongs to, or null (sign-up is refused, D-006).
 * Uses the GIN index on universities.domains; when several match, the most specific
 * (longest) domain wins.
 */
export async function findUniversityByEmail(db: Db, email: string): Promise<UniversityMatch | null> {
  const candidates = domainCandidates(email);
  if (candidates.length === 0) return null;
  const rows = await db
    .select({
      slug: universities.slug,
      name: universities.name,
      shortName: universities.shortName,
      domains: universities.domains,
    })
    .from(universities)
    .where(and(eq(universities.active, true), arrayOverlaps(universities.domains, candidates)));

  // candidates are longest first, so the first candidate any row lists is the most specific.
  for (const candidate of candidates) {
    const row = rows.find((r) => r.domains.includes(candidate));
    if (row) return { slug: row.slug, name: row.name, shortName: row.shortName, domain: candidate };
  }
  return null;
}
