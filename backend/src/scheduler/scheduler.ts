import { Inject, Injectable, Logger, Module } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { eq, sql } from 'drizzle-orm';
import { AuditModule, AuditService } from '../audit/audit.module';
import { dhakaToday } from '../common/dhaka-time';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { jobRuns } from '../db/schema';
import { bestMatchKey, discoverKeys } from '../discover/keys';
import { profileKey } from '../profiles/profiles.service';
import { RedisService } from '../redis/redis.module';
import { CloudinaryModule, CloudinaryService } from '../uploads/cloudinary.service';

const TZ = 'Asia/Dhaka';
/** Soft-deleted accounts are anonymised after this many days (D-014). */
export const HARD_DELETE_DAYS = 30;
/** Pending uploads nobody confirmed are removed after this long. */
export const ORPHAN_UPLOAD_HOURS = 24;

/** "2026-12-11T14" in Dhaka time: one key per hour. */
const dhakaHour = (d = new Date()) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(0, 13);
/** One key per 10 minutes. */
const dhakaTenMinutes = (d = new Date()) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(0, 15);

/**
 * The worker's daily and hourly jobs (C4 part B). Each run takes a `job_runs` row keyed by its
 * period first (UNIQUE run_key), so a second worker or a retry of the same period does nothing.
 * A failed run may be retried; a done or running one may not.
 */
@Injectable()
export class SchedulerService {
  private readonly logger = new Logger('Scheduler');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  /** Runs `work` once per `runKey`. Returns null when another run already took (or did) it. */
  async runOnce<T>(job: string, runKey: string, work: () => Promise<T>): Promise<T | null> {
    const claimed = await this.db
      .insert(jobRuns)
      .values({ job, runKey })
      .onConflictDoUpdate({
        target: jobRuns.runKey,
        set: { status: 'running', attempts: sql`${jobRuns.attempts} + 1`, error: null, startedAt: sql`now()`, finishedAt: null },
        setWhere: sql`${jobRuns.status} = 'failed'`,
      })
      .returning({ id: jobRuns.id });
    if (!claimed.length) return null;
    try {
      const out = await work();
      await this.db.update(jobRuns).set({ status: 'done', finishedAt: new Date() }).where(eq(jobRuns.id, claimed[0].id));
      this.logger.log(`${runKey} done ${JSON.stringify(out)}`);
      return out;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.db.update(jobRuns).set({ status: 'failed', error: message.slice(0, 2000), finishedAt: new Date() }).where(eq(jobRuns.id, claimed[0].id));
      this.logger.error(`${runKey} failed: ${message}`);
      return null;
    }
  }

  // ---------- the jobs ----------

  @Cron('0 */10 * * * *', { name: 'lift-suspensions', timeZone: TZ })
  cronLift() {
    return this.runOnce('lift-suspensions', `lift-suspensions:${dhakaTenMinutes()}`, () => this.liftSuspensions());
  }

  /** Timed suspensions that ended become active again (the guards already treat them as active). */
  async liftSuspensions() {
    const lifted = await this.db.transaction(async (tx) => {
      const rows = (
        await tx.execute<{ id: string }>(sql`
          UPDATE users SET status = 'active', suspended_until = NULL, suspend_reason = NULL
          WHERE status = 'suspended' AND suspended_until IS NOT NULL AND suspended_until <= now()
          RETURNING id`)
      ).rows;
      for (const r of rows) {
        await this.audit.log({ actorRole: 'system', action: 'system.suspension_lifted', targetType: 'user', targetId: r.id, data: {} }, tx);
      }
      return rows.map((r) => r.id);
    });
    await this.dropCaches(lifted);
    return { lifted: lifted.length };
  }

  @Cron('0 15 * * * *', { name: 'cleanup-orphan-uploads', timeZone: TZ })
  cronOrphans() {
    return this.runOnce('cleanup-orphan-uploads', `cleanup-orphan-uploads:${dhakaHour()}`, () => this.cleanupOrphanUploads());
  }

  /** Signed uploads that were never confirmed: removed from Cloudinary, marked deleted. */
  async cleanupOrphanUploads() {
    const rows = (
      await this.db.execute<{ id: string; public_id: string }>(sql`
        SELECT id, public_id FROM uploads
        WHERE status = 'pending' AND created_at < now() - make_interval(hours => ${ORPHAN_UPLOAD_HOURS})
        ORDER BY created_at LIMIT 500`)
    ).rows;
    let removed = 0;
    for (const r of rows) {
      await this.cloudinary.destroy(r.public_id);
      await this.db.execute(sql`UPDATE uploads SET status = 'deleted' WHERE id = ${r.id}::uuid AND status = 'pending'`);
      removed++;
    }
    return { removed };
  }

  @Cron('0 5 * * * *', { name: 'stats-snapshot', timeZone: TZ })
  cronStats() {
    return this.runOnce('stats-snapshot', `stats-snapshot:${dhakaHour()}`, () => this.statsSnapshot());
  }

  /** Today's row in daily_stats (Dhaka day), refreshed hourly; the admin dashboard cache is dropped. */
  async statsSnapshot(day = dhakaToday()) {
    await this.db.execute(sql`
      INSERT INTO daily_stats (day, users, verified, by_gender, by_department, by_objective, matches, messages, reports, updated_at)
      SELECT ${day}::date,
        (SELECT count(*) FROM users WHERE role = 'user' AND deleted_at IS NULL),
        (SELECT count(*) FROM users WHERE role = 'user' AND deleted_at IS NULL AND email_verified_at IS NOT NULL),
        (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT coalesce(p.gender::text, 'unknown') k, count(*) n FROM profiles p JOIN users u ON u.id = p.user_id WHERE u.role = 'user' AND u.deleted_at IS NULL GROUP BY 1) g),
        (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT coalesce(p.department, 'unknown') k, count(*) n FROM profiles p JOIN users u ON u.id = p.user_id WHERE u.role = 'user' AND u.deleted_at IS NULL GROUP BY 1) d),
        (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT coalesce(o::text, 'unknown') k, count(*) n FROM profiles p JOIN users u ON u.id = p.user_id CROSS JOIN LATERAL unnest(CASE WHEN cardinality(p.objectives) = 0 THEN ARRAY[NULL]::objective[] ELSE p.objectives END) o WHERE u.role = 'user' AND u.deleted_at IS NULL GROUP BY 1) o),
        (SELECT count(*) FROM matches WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date = ${day}::date),
        0,
        (SELECT count(*) FROM reports WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date = ${day}::date),
        now()
      ON CONFLICT (day) DO UPDATE SET users = excluded.users, verified = excluded.verified, by_gender = excluded.by_gender,
        by_department = excluded.by_department, by_objective = excluded.by_objective, matches = excluded.matches,
        reports = excluded.reports, updated_at = now()`);
    await this.redis.invalidate('admin:stats');
    return { day };
  }

  @Cron('0 0 3 * * *', { name: 'purge', timeZone: TZ })
  cronPurge() {
    return this.runOnce('purge', `purge:${dhakaToday()}`, () => this.purge());
  }

  /** Expired codes and tokens, old read notifications and old job rows. */
  async purge() {
    const n = async (q: ReturnType<typeof sql>) => (await this.db.execute(q)).rowCount ?? 0;
    return {
      otps: await n(sql`DELETE FROM email_otps WHERE expires_at < now() - interval '1 day'`),
      refreshTokens: await n(sql`DELETE FROM refresh_tokens WHERE expires_at < now() - interval '1 day'`),
      notifications: await n(sql`DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < now() - interval '90 days'`),
      jobRuns: await n(sql`DELETE FROM job_runs WHERE started_at < now() - interval '60 days' AND status <> 'running'`),
    };
  }

  @Cron('0 30 3 * * *', { name: 'hard-delete', timeZone: TZ })
  cronHardDelete() {
    return this.runOnce('hard-delete', `hard-delete:${dhakaToday()}`, () => this.hardDelete());
  }

  /**
   * Accounts deleted more than 30 days ago are anonymised (D-014): personal data and photos go,
   * the user row stays so reports and the append-only audit log still point somewhere.
   */
  async hardDelete() {
    const due = (
      await this.db.execute<{ id: string }>(sql`
        SELECT id FROM users
        WHERE deleted_at < now() - make_interval(days => ${HARD_DELETE_DAYS}) AND email NOT LIKE 'deleted+%'
        ORDER BY deleted_at LIMIT 200`)
    ).rows.map((r) => r.id);
    let photos = 0;
    for (const id of due) {
      const files = await this.db.transaction(async (tx) => {
        const up = (await tx.execute<{ public_id: string }>(sql`
          UPDATE uploads SET status = 'deleted' WHERE user_id = ${id}::uuid AND status <> 'deleted' RETURNING public_id`)).rows;
        await tx.execute(sql`DELETE FROM photos WHERE user_id = ${id}::uuid`);
        await tx.execute(sql`DELETE FROM profile_embeddings WHERE user_id = ${id}::uuid`);
        await tx.execute(sql`DELETE FROM refresh_tokens WHERE user_id = ${id}::uuid`);
        await tx.execute(sql`DELETE FROM notifications WHERE user_id = ${id}::uuid`);
        await tx.execute(sql`DELETE FROM interests WHERE from_id = ${id}::uuid OR to_id = ${id}::uuid`);
        await tx.execute(sql`UPDATE matches SET unmatched_at = coalesce(unmatched_at, now()) WHERE ${id}::uuid IN (user_a, user_b)`);
        await tx.execute(sql`
          UPDATE profiles SET name = 'Deleted user', gender = NULL, phone = NULL, whatsapp = NULL, instagram = NULL,
            telegram = NULL, snapchat = NULL, department = NULL, session = NULL, area = NULL, profession = NULL, bio = NULL,
            hobbies = '{}', life_thoughts = NULL, partner_preferences = NULL, hidden_at = coalesce(hidden_at, now())
          WHERE user_id = ${id}::uuid`);
        await tx.execute(sql`
          UPDATE users SET email = 'deleted+' || id || '@onlyyou.invalid', password_hash = '!', last_seen_at = NULL
          WHERE id = ${id}::uuid`);
        await this.audit.log({ actorRole: 'system', action: 'system.user_anonymised', targetType: 'user', targetId: id, data: { photos: up.length } }, tx);
        return up.map((u) => u.public_id);
      });
      for (const f of files) await this.cloudinary.destroy(f);
      photos += files.length;
    }
    await this.dropCaches(due);
    return { anonymised: due.length, photos };
  }

  private async dropCaches(ids: string[]) {
    if (ids.length) await this.redis.invalidate(...ids.flatMap((id) => [profileKey(id), bestMatchKey(id), ...discoverKeys(id)]));
  }
}

@Module({
  imports: [AuditModule, CloudinaryModule],
  providers: [SchedulerService],
  exports: [SchedulerService],
})
export class SchedulerModule {}

