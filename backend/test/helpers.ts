import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import Redis from 'ioredis';
import type { Response } from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { createDb, Db } from '../src/db/client';
import { MailService, OtpMail } from '../src/mail/mail.service';

/** Stands in for Brevo: keeps every email in memory so tests can read the codes. */
export class FakeMail {
  sent: OtpMail[] = [];
  async sendOtp(mail: OtpMail): Promise<boolean> {
    this.sent.push(mail);
    return true;
  }
  lastCode(to: string, purpose: OtpMail['purpose'] = 'verify'): string {
    const mail = [...this.sent].reverse().find((m) => m.to === to && m.purpose === purpose);
    if (!mail) throw new Error(`no ${purpose} email to ${to}`);
    return mail.code;
  }
}

/** Boots the real api (same setup as main.ts) against the test database, with fake email. */
export async function bootApp(mail: FakeMail = new FakeMail()): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue(mail)
    .compile();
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
    sql`TRUNCATE users, audit_logs, email_otps, job_runs, daily_stats, university_requests RESTART IDENTITY CASCADE`,
  );
}

/** Deletes only this test run's keys (`oy-test:*`). Never FLUSHDB: the Redis is shared (D-003). */
export async function resetRedis(): Promise<void> {
  if (!process.env.REDIS_PREFIX?.includes('test')) throw new Error('resetRedis only runs on the test prefix');
  const redis = new Redis(process.env.REDIS_URL!);
  try {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${process.env.REDIS_PREFIX}:*`, 'COUNT', 500);
      if (keys.length) await redis.del(...keys);
      cursor = next;
    } while (cursor !== '0');
  } finally {
    redis.disconnect();
  }
}

/** name → value of every cookie the response sets. */
export function cookiesOf(res: Response): Record<string, string> {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return Object.fromEntries(raw.map((c) => c.split(';')[0].split('=') as [string, string]));
}

/** The raw Set-Cookie line for one cookie name (to check its flags). */
export function setCookieLine(res: Response, name: string): string | undefined {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.find((c) => c.startsWith(`${name}=`));
}

/** A different client IP per test, so rate limits from one test don't leak into another. */
let ipCounter = 0;
export const nextIp = () => `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
