// Opaque keyset cursor for the discover list (system_design.md §4.4, D-007).
// `c` is created_at exactly as PostgreSQL printed it (microseconds kept: a JS Date would round
// them away and the next page could repeat or skip a row), `i` is the user id (tie-breaker).

export type Cursor = { c: string; i: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// e.g. "2026-12-11 10:20:30.123456+00"
const PG_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)$/;

export const encodeCursor = (c: Cursor): string => Buffer.from(JSON.stringify(c)).toString('base64url');

/** The cursor, or null when it is missing, garbled or forged into something unsafe. */
export function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<Cursor>;
    if (typeof v.c === 'string' && typeof v.i === 'string' && PG_TIMESTAMP.test(v.c) && UUID.test(v.i)) {
      return { c: v.c, i: v.i };
    }
  } catch {
    /* not base64url JSON */
  }
  return null;
}

/** Midnight in Dhaka (UTC+6, no DST) after the given Dhaka day, as a Unix time in seconds. */
export function dhakaMidnightAfter(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d, 18) / 1000);
}
