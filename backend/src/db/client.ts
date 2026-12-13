import { Logger } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;

const log = new Logger('Database');

/**
 * One connection pool + Drizzle instance. Used by the app, the seed script and tests.
 *
 * Neon closes idle connections and suspends compute after a few idle minutes. When that happens
 * `pg` emits `error` on the pool for the idle client it lost; with no listener Node treats that as
 * an uncaught exception and the whole api (and every open socket) dies. So:
 * - an `error` listener logs it; pg has already dropped that client and the next query opens a new one;
 * - idle clients are closed by us first (30 s), well before Neon does;
 * - TCP keep-alive notices a dead connection instead of waiting on it;
 * - a request waits at most 10 s for a free connection and a query runs at most 20 s, so a burst
 *   of socket reconnects queues up and fails cleanly instead of hanging forever.
 */
export function createDb(connectionString: string, opts: { max?: number } = {}): { db: Db; pool: Pool } {
  const pool = new Pool({
    connectionString,
    // Neon offers SCRAM-SHA-256-PLUS; binding the login to the TLS channel
    // stops a man-in-the-middle from replaying it.
    enableChannelBinding: true,
    max: opts.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    statement_timeout: 20_000,
    query_timeout: 25_000,
    application_name: 'onlyyou',
  });
  pool.on('error', (err) => log.warn(`idle connection lost (${err.message}); it will be replaced`));
  pool.on('connect', (client) => {
    // A client that breaks while checked out also emits on itself; without this it would crash too.
    client.on('error', (err) => log.warn(`connection error: ${err.message}`));
  });
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  return { db, pool };
}
