import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { createDb, Db } from '../src/db/client';

/** Boots the real api (same setup as main.ts) against the test database. */
export async function bootApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error', 'warn'] });
  configureApp(app);
  await app.init();
  return app;
}

/** A direct database handle for arranging and checking rows. */
export function testDb(): ReturnType<typeof createDb> {
  return createDb(process.env.DATABASE_URL!);
}

/** Empties every table (TRUNCATE is allowed on audit_logs; UPDATE/DELETE are not). */
export async function resetDb(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE users, audit_logs, email_otps, job_runs, daily_stats RESTART IDENTITY CASCADE`,
  );
}
