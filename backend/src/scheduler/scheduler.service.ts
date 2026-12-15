import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { SessionsService } from '../auth/sessions.service';
import { dhakaToday } from '../common/dhaka-time';
import { jobLog } from '../common/job-log';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { jobRuns } from '../db/schema';
import { ADMIN_STATS_KEY, ADMIN_VERSION, unreadKey, userCacheKeys } from '../discover/keys';
import { MIN_COMPLETION } from '../discover/discover.service';
import { RedisService } from '../redis/redis.service';
import { CloudinaryService } from '../uploads/cloudinary.service';

const TZ = 'Asia/Dhaka';
/** Soft-deleted accounts are anonymised after this many days (D-014). */
export const HARD_DELETE_DAYS = 30;
/** Pending uploads nobody confirmed are removed after this long. */
export const ORPHAN_UPLOAD_HOURS = 24;
/** Auto suspend: this many different people with open reports on someone in the window… */
export const AUTO_SUSPEND_REPORTERS = 5;
export const AUTO_SUSPEND_WINDOW_DAYS = 7;
/** …suspends them for this long, until an admin reviews it (the lift job ends it otherwise). */
export const AUTO_SUSPEND_DAYS = 7;
/** Nudges go to people away this long, at most once per kind per NUDGE_EVERY_DAYS. */
export const NUDGE_AWAY_DAYS = 3;
export const NUDGE_EVERY_DAYS = 7;
const NUDGE_BATCH = 500;

/** Kinds of `system` notifications the scheduler writes; `link` is where a click goes. */
export const NUDGES = {
  missing_partners: '/discover',
  pending_admirers: '/discover',
  complete_profile: '/me/edit',
} as const;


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
    private readonly sessions: SessionsService,
  ) {}

  /** Runs `work` once per `runKey`. Returns null when another run already took (or did) it. */
  async runOnce<T>(job: string, runKey: string, work: () => Promise<T>): Promise<T | null> {
    jobLog(job, `tick ${runKey}`);
    const claimed = await this.db
      .insert(jobRuns)
      .values({ job, runKey })
      .onConflictDoUpdate({
        target: jobRuns.runKey,
        set: { status: 'running', attempts: sql`${jobRuns.attempts} + 1`, error: null, startedAt: sql`now()`, finishedAt: null },
        setWhere: sql`${jobRuns.status} = 'failed'`,
      })
      .returning({ id: jobRuns.id });
    if (!claimed.length) {
      jobLog(job, `skip ${runKey} (already done or running elsewhere)`);
      return null;
    }
    const started = Date.now();
    jobLog(job, `start ${runKey}`);
    try {
      const out = await work();
      jobLog(job, `done ${runKey} in ${Date.now() - started} ms ${JSON.stringify(out)}`);
      await this.db.update(jobRuns).set({ status: 'done', finishedAt: new Date() }).where(eq(jobRuns.id, claimed[0].id));
      this.logger.log(`${runKey} done ${JSON.stringify(out)}`);
      return out;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.db.update(jobRuns).set({ status: 'failed', error: message.slice(0, 2000), finishedAt: new Date() }).where(eq(jobRuns.id, claimed[0].id));
      this.logger.error(`${runKey} failed: ${message}`);
      jobLog(job, `FAILED ${runKey}: ${message}`);
      return null;
    }
  }

  // ---------- the jobs ----------

  @Cron('0 */10 * * * *', { name: 'lift-suspensions', timeZone: TZ })
  cronLift() {
    return this.runOnce('lift-suspensions', `lift-suspensions:${dhakaTenMinutes()}`, () => this.liftSuspensions());
  }

  /**
   * Suspension withdrawal: timed suspensions that ended become active again (the guards already
   * treat them as active) and the person gets a "welcome back" notification that opens Discover.
   */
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
        await tx.execute(sql`
          INSERT INTO notifications (user_id, type, data)
          VALUES (${r.id}::uuid, 'system', ${JSON.stringify({ kind: 'suspension_lifted', link: '/discover' })}::jsonb)`);
      }
      return rows.map((r) => r.id);
    });
    for (const id of lifted) jobLog('lift-suspensions', `lifted ${id}`);
    await this.dropCaches(lifted);
    if (lifted.length) await this.adminChanged();
    return { lifted: lifted.length };
  }

  @Cron('0 20 * * * *', { name: 'auto-suspend', timeZone: TZ })
  cronAutoSuspend() {
    return this.runOnce('auto-suspend', `auto-suspend:${dhakaHour()}`, () => this.autoSuspend());
  }

  /**
   * Auto suspend: someone with open reports from AUTO_SUSPEND_REPORTERS different people in the
   * last AUTO_SUSPEND_WINDOW_DAYS is suspended for AUTO_SUSPEND_DAYS, every session ends, and an
   * admin reviews the reports (lifting it early, or making it longer). Auto-hide (3 reports in a
   * day) already took them off lists; this also stops them chatting. A person this job already
   * suspended inside the window is not suspended again for the same reports.
   */
  async autoSuspend() {
    const { suspended, families } = await this.db.transaction(async (tx) => {
      const rows = (
        await tx.execute<{ id: string; n: string }>(sql`
          WITH flagged AS (
            SELECT r.reported_id AS id, count(DISTINCT r.reporter_id) AS n
            FROM reports r JOIN users u ON u.id = r.reported_id
            WHERE r.status = 'open' AND r.created_at > now() - make_interval(days => ${AUTO_SUSPEND_WINDOW_DAYS})
              AND u.role = 'user' AND u.status = 'active' AND u.deleted_at IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM audit_logs a
                WHERE a.action = 'system.auto_suspend' AND a.target_id = u.id::text
                  AND a.created_at > now() - make_interval(days => ${AUTO_SUSPEND_WINDOW_DAYS}))
            GROUP BY 1 HAVING count(DISTINCT r.reporter_id) >= ${AUTO_SUSPEND_REPORTERS}
            LIMIT 200
          )
          UPDATE users u SET status = 'suspended',
            suspended_until = now() + make_interval(days => ${AUTO_SUSPEND_DAYS}),
            suspend_reason = 'reported by ' || f.n || ' people, waiting for an admin to review it'
          FROM flagged f WHERE u.id = f.id AND u.status = 'active'
          RETURNING u.id, f.n`)
      ).rows;
      const fam: string[] = [];
      for (const r of rows) {
        fam.push(...(await this.sessions.revokeAll(r.id, tx)));
        await this.audit.log(
          { actorRole: 'system', action: 'system.auto_suspend', targetType: 'user', targetId: r.id, data: { reporters: Number(r.n), days: AUTO_SUSPEND_DAYS } },
          tx,
        );
      }
      return { suspended: rows, families: fam };
    });
    // After the commit: their access tokens stop working now, not when they expire.
    await this.sessions.denyAccess(families);
    for (const r of suspended) jobLog('auto-suspend', `suspended ${r.id} (${r.n} reporters) for ${AUTO_SUSPEND_DAYS} days`);
    await this.dropCaches(suspended.map((r) => r.id));
    if (suspended.length) await this.adminChanged();
    return { suspended: suspended.length };
  }

  @Cron('0 0 19 * * *', { name: 'nudges', timeZone: TZ })
  cronNudges() {
    return this.runOnce('nudges', `nudges:${dhakaToday()}`, () => this.nudges());
  }

  /**
   * Evening nudges for people who have been away NUDGE_AWAY_DAYS (system notifications whose
   * `link` the bell opens; at most one per kind per NUDGE_EVERY_DAYS):
   *  - pending_admirers: someone shot their shot and they haven't answered → Discover
   *  - missing_partners: a ready profile, new people joined since their last visit → Discover
   *  - complete_profile: not on the lists yet (under MIN_COMPLETION %) → Edit profile
   */
  async nudges() {
    const away = sql`u.role = 'user' AND u.status = 'active' AND u.deleted_at IS NULL AND u.email_verified_at IS NOT NULL
      AND p.paused_at IS NULL AND p.hidden_at IS NULL
      AND coalesce(u.last_seen_at, u.created_at) < now() - make_interval(days => ${NUDGE_AWAY_DAYS})`;
    const notNudged = (kind: keyof typeof NUDGES) => sql`NOT EXISTS (
      SELECT 1 FROM notifications n
      WHERE n.user_id = u.id AND n.type = 'system' AND n.data->>'kind' = ${kind}
        AND n.created_at > now() - make_interval(days => ${NUDGE_EVERY_DAYS}))`;
    const send = async (kind: keyof typeof NUDGES, rows: { id: string; n?: string | number }[]) => {
      if (!rows.length) return 0;
      await this.db.execute(sql`
        INSERT INTO notifications (user_id, type, data)
        SELECT x.id::uuid, 'system', jsonb_build_object('kind', ${kind}::text, 'link', ${NUDGES[kind]}::text, 'count', x.n)
        FROM jsonb_to_recordset(${JSON.stringify(rows.map((r) => ({ id: r.id, n: Number(r.n ?? 0) })))}::jsonb) AS x(id text, n int)`);
      await this.redis.invalidate(...rows.map((r) => unreadKey(r.id)));
      jobLog('nudges', `${kind}: ${rows.length} user(s) -> ${NUDGES[kind]}`);
      return rows.length;
    };

    const admirers = (
      await this.db.execute<{ id: string; n: string }>(sql`
        SELECT u.id, count(*) AS n
        FROM users u JOIN profiles p ON p.user_id = u.id
        JOIN interests i ON i.to_id = u.id
        JOIN users su ON su.id = i.from_id AND su.status = 'active' AND su.deleted_at IS NULL
        WHERE ${away} AND ${notNudged('pending_admirers')}
          AND NOT EXISTS (SELECT 1 FROM interests back WHERE back.from_id = u.id AND back.to_id = i.from_id)
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = u.id AND b.blocked_id = i.from_id) OR (b.blocker_id = i.from_id AND b.blocked_id = u.id))
        GROUP BY u.id LIMIT ${NUDGE_BATCH}`)
    ).rows;
    const pending = await send('pending_admirers', admirers);

    // One nudge per evening at most: people told about admirers (in this run or an earlier one
    // today) don't also get this one.
    const partners = (
      await this.db.execute<{ id: string; n: string }>(sql`
        SELECT u.id,
          (SELECT count(*) FROM profiles q JOIN users qu ON qu.id = q.user_id
           WHERE qu.created_at > coalesce(u.last_seen_at, u.created_at) AND qu.id <> u.id
             AND qu.role = 'user' AND qu.status = 'active' AND qu.deleted_at IS NULL AND qu.email_verified_at IS NOT NULL
             AND q.completion >= ${MIN_COMPLETION} AND q.paused_at IS NULL AND q.hidden_at IS NULL
             AND q.gender = ANY(p.interested_in)) AS n
        FROM users u JOIN profiles p ON p.user_id = u.id
        WHERE ${away} AND ${notNudged('missing_partners')} AND p.completion >= ${MIN_COMPLETION}
          AND cardinality(p.interested_in) > 0
          AND NOT EXISTS (
            SELECT 1 FROM notifications n
            WHERE n.user_id = u.id AND n.type = 'system' AND n.data->>'kind' = 'pending_admirers'
              AND n.created_at > now() - interval '20 hours')
        LIMIT ${NUDGE_BATCH}`)
    ).rows;
    const missing = await send('missing_partners', partners);

    const unfinished = (
      await this.db.execute<{ id: string; n: number }>(sql`
        SELECT u.id, p.completion AS n
        FROM users u JOIN profiles p ON p.user_id = u.id
        WHERE ${away} AND ${notNudged('complete_profile')} AND p.completion < ${MIN_COMPLETION}
        LIMIT ${NUDGE_BATCH}`)
    ).rows;
    const complete = await send('complete_profile', unfinished);

    return { pending_admirers: pending, missing_partners: missing, complete_profile: complete };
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
    await this.redis.invalidate(ADMIN_STATS_KEY);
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
    if (ids.length) await this.redis.invalidate(...ids.flatMap(userCacheKeys));
  }

  /** The admin dashboard numbers and lists show a scheduler change at once. */
  private async adminChanged() {
    await this.redis.invalidate(ADMIN_STATS_KEY);
    await this.redis.bump(ADMIN_VERSION);
  }
}
