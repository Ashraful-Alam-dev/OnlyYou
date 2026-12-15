import { Inject, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { and, eq, sql, SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { SessionsService } from '../auth/sessions.service';
import { DIVISIONS, isDistrictOf, type Division } from '../common/bangladesh';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { notifications, profiles, reports, universities, universityRequests, users } from '../db/schema';
import { ProfilesService } from '../profiles/profiles.service';
import { ADMIN_STATS_KEY, ADMIN_VERSION, unreadKey } from '../discover/keys';
import { RedisService } from '../redis/redis.service';

export type Actor = { id: string; ip: string; userAgent: string | null };
export type PageQuery = { page?: number; pageSize?: number; sort?: string; order?: 'asc' | 'desc' };
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Soft-deleted users can come back for this long (D-014). */
export const RESTORE_DAYS = 30;
const STATS_TTL = 5 * 60;
/** Admin lists (users, reports, university requests): versioned, so an admin action shows at once. */
const LIST_TTL = 60;

/**
 * Admin API (C4 part B). Every change and its audit row commit in one transaction (D-015).
 * Suspension and deletion end every session of the user at once.
 */
@Injectable()
export class AdminService {
  private readonly logger = new Logger('Admin');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly sessions: SessionsService,
    private readonly profiles: ProfilesService,
    private readonly redis: RedisService,
  ) {}

  // ---------- dashboard ----------

  stats() {
    return this.redis.getOrSet(ADMIN_STATS_KEY, STATS_TTL, async () => {
      const one = async <T>(q: SQL) => (await this.db.execute<T & Record<string, unknown>>(q)).rows;
      const [totals] = await one<Record<string, string>>(sql`
        SELECT
          (SELECT count(*) FROM users WHERE role = 'user' AND deleted_at IS NULL) AS users,
          (SELECT count(*) FROM users WHERE role = 'user' AND email_verified_at IS NOT NULL) AS verified,
          (SELECT count(*) FROM users WHERE role = 'user' AND last_seen_at > now() - interval '7 days' AND deleted_at IS NULL) AS active7d,
          (SELECT count(*) FROM users WHERE status = 'suspended' AND deleted_at IS NULL) AS suspended,
          (SELECT count(*) FROM users WHERE role = 'user' AND deleted_at IS NOT NULL) AS deleted,
          (SELECT count(*) FROM matches WHERE unmatched_at IS NULL) AS matches,
          (SELECT count(*) FROM reports WHERE status = 'open') AS open_reports,
          (SELECT count(*) FROM university_requests WHERE status = 'open') AS open_requests
      `);
      const live = sql`u.role = 'user' AND u.deleted_at IS NULL AND u.email_verified_at IS NOT NULL`;
      const group = (expr: SQL, label: SQL, limit = 50) =>
        one<{ key: string | null; label: string | null; count: string }>(sql`
          SELECT ${expr} AS key, ${label} AS label, count(*) AS count
          FROM users u JOIN profiles p ON p.user_id = u.id LEFT JOIN universities uni ON uni.slug = p.university_slug
          WHERE ${live} GROUP BY 1, 2 ORDER BY 3 DESC, 1 LIMIT ${limit}
        `);
      const counts = (rows: { key: string | null; label: string | null; count: string }[]) =>
        rows.map((r) => ({ key: r.key ?? 'unknown', label: r.label ?? 'Not set', count: Number(r.count) }));
      const perDay = await one<{ day: string; matches: string; signups: string }>(sql`
        WITH days AS (
          SELECT generate_series((now() AT TIME ZONE 'Asia/Dhaka')::date - 29, (now() AT TIME ZONE 'Asia/Dhaka')::date, interval '1 day')::date AS day
        )
        SELECT d.day::text AS day,
          (SELECT count(*) FROM matches m WHERE (m.created_at AT TIME ZONE 'Asia/Dhaka')::date = d.day) AS matches,
          (SELECT count(*) FROM users u WHERE u.role = 'user' AND (u.created_at AT TIME ZONE 'Asia/Dhaka')::date = d.day) AS signups
        FROM days d ORDER BY d.day
      `);
      const t = (k: string) => Number(totals[k]);
      return {
        totals: {
          users: t('users'),
          verified: t('verified'),
          active7d: t('active7d'),
          suspended: t('suspended'),
          deleted: t('deleted'),
          matches: t('matches'),
          openReports: t('open_reports'),
          openUniversityRequests: t('open_requests'),
        },
        byUniversity: counts(await group(sql`p.university_slug`, sql`uni.short_name`)),
        byDivision: counts(await group(sql`p.division::text`, sql`initcap(p.division::text)`)),
        byDistrict: counts(await group(sql`p.district`, sql`p.district`, 15)),
        byGender: counts(await group(sql`p.gender::text`, sql`replace(initcap(p.gender::text), '_', ' ')`)),
        // Objectives are a list (D-030): one count per choice; people who picked none count as "Not set".
        byObjective: counts(
          await one<{ key: string | null; label: string | null; count: string }>(sql`
            SELECT o::text AS key, replace(initcap(o::text), '_', ' ') AS label, count(*) AS count
            FROM users u JOIN profiles p ON p.user_id = u.id
            CROSS JOIN LATERAL unnest(CASE WHEN cardinality(p.objectives) = 0 THEN ARRAY[NULL]::objective[] ELSE p.objectives END) o
            WHERE ${live} GROUP BY 1, 2 ORDER BY 3 DESC, 1`),
        ),
        perDay: perDay.map((d) => ({ day: d.day, matches: Number(d.matches), signups: Number(d.signups) })),
        computedAt: new Date().toISOString(),
      };
    });
  }

  /**
   * Cache-aside for a paged admin list: the key holds the list name, the current admin version
   * and the query, so a bump (any admin action, new report or request) makes every page stale.
   */
  private async cachedList<T>(name: string, q: object, load: () => Promise<T>): Promise<T> {
    const v = await this.redis.version(ADMIN_VERSION);
    return this.redis.getOrSet(`admin:${name}:v${v}:${JSON.stringify(q)}`, LIST_TTL, load);
  }

  /** After any admin change: the dashboard numbers and every cached list are dropped. */
  private async changed() {
    await this.redis.invalidate(ADMIN_STATS_KEY);
    await this.redis.bump(ADMIN_VERSION);
  }

  // ---------- users ----------

  users(q: PageQuery & { q?: string; status?: string }) {
    return this.cachedList('users', q, () => this.loadUsers(q));
  }

  private async loadUsers(q: PageQuery & { q?: string; status?: string }) {
    const { page, pageSize, offset } = paging(q);
    const where: SQL[] = [sql`TRUE`];
    if (q.q?.trim()) {
      const like = `%${q.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      where.push(sql`(u.email ILIKE ${like} OR p.name ILIKE ${like} OR u.id::text = ${q.q.trim()})`);
    }
    if (q.status === 'active') where.push(sql`u.status = 'active' AND u.deleted_at IS NULL`);
    if (q.status === 'suspended') where.push(sql`u.status = 'suspended' AND u.deleted_at IS NULL`);
    if (q.status === 'deleted') where.push(sql`u.deleted_at IS NOT NULL`);
    const sortCol = { createdAt: 'u.created_at', name: 'p.name', email: 'u.email', lastSeenAt: 'u.last_seen_at', openReports: 'open_reports' }[q.sort ?? 'createdAt'] ?? 'u.created_at';
    const order = sql.raw(`${sortCol} ${q.order === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, u.id`);
    const filter = sql.join(where, sql` AND `);
    const rows = await this.db.execute<UserRow>(sql`
      ${USER_SELECT}
      WHERE ${filter}
      ORDER BY ${order}
      LIMIT ${pageSize} OFFSET ${offset}
    `);
    const [{ n }] = (await this.db.execute<{ n: string }>(sql`SELECT count(*) AS n FROM users u JOIN profiles p ON p.user_id = u.id WHERE ${filter}`)).rows;
    return { items: rows.rows.map(toAdminUser), total: Number(n), page, pageSize };
  }

  async user(id: string) {
    const res = await this.db.execute<UserRow>(sql`${USER_SELECT} WHERE u.id = ${id}`);
    if (!res.rows[0]) throw new NotFoundException('User not found.');
    return toAdminUser(res.rows[0]);
  }

  /** Suspend for `days` (null = until lifted): sessions and lists end now. */
  async suspend(actor: Actor, id: string, reason: string, days: number | null) {
    const target = await this.actionable(actor, id);
    const until = days ? new Date(Date.now() + days * 86_400_000) : null;
    const families = await this.db.transaction(async (tx) => {
      await tx.update(users).set({ status: 'suspended', suspendedUntil: until, suspendReason: reason }).where(eq(users.id, id));
      const fam = await this.sessions.revokeAll(id, tx);
      await this.log(tx, actor, 'admin.user_suspend', id, { reason, days, until });
      return fam;
    });
    await this.endEverything(id, families);
    await this.changed();
    this.logger.warn(`user ${target.id} suspended (${days ?? '∞'} days)`);
    return this.user(id);
  }

  async unsuspend(actor: Actor, id: string, reason = 'lifted by an admin') {
    await this.actionable(actor, id);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ status: 'active', suspendedUntil: null, suspendReason: null }).where(eq(users.id, id));
      await this.log(tx, actor, 'admin.user_unsuspend', id, { reason });
    });
    await this.profiles.invalidate(id);
    await this.changed();
    return this.user(id);
  }

  /** Soft delete (D-014): hidden everywhere, sessions revoked, restorable for 30 days. */
  async softDelete(actor: Actor, id: string, reason: string) {
    const target = await this.actionable(actor, id);
    if (target.deletedAt) throw unprocessable('Already deleted.', 'already_deleted');
    const families = await this.db.transaction(async (tx) => {
      await tx.update(users).set({ deletedAt: new Date() }).where(eq(users.id, id));
      const fam = await this.sessions.revokeAll(id, tx);
      await this.log(tx, actor, 'admin.user_delete', id, { reason });
      return fam;
    });
    await this.endEverything(id, families);
    await this.changed();
    return this.user(id);
  }

  async restore(actor: Actor, id: string) {
    const target = await this.actionable(actor, id);
    if (!target.deletedAt) throw unprocessable('This account is not deleted.', 'not_deleted');
    if (Date.now() - target.deletedAt.getTime() > RESTORE_DAYS * 86_400_000) {
      throw unprocessable(`Accounts can be restored for ${RESTORE_DAYS} days only.`, 'too_late');
    }
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ deletedAt: null }).where(eq(users.id, id));
      await this.log(tx, actor, 'admin.user_restore', id, {});
    });
    await this.profiles.invalidate(id);
    await this.changed();
    return this.user(id);
  }

  /** Clears an auto-hide (3 reports) after review. */
  async unhide(actor: Actor, id: string) {
    await this.actionable(actor, id);
    await this.db.transaction(async (tx) => {
      await tx.update(profiles).set({ hiddenAt: null }).where(eq(profiles.userId, id));
      await this.log(tx, actor, 'admin.user_unhide', id, {});
    });
    await this.profiles.invalidate(id);
    await this.changed();
    return this.user(id);
  }

  private async actionable(actor: Actor, id: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, id));
    if (!u) throw new NotFoundException('User not found.');
    if (u.id === actor.id) throw unprocessable("You can't do that to your own account.", 'self');
    if (u.role === 'admin') throw unprocessable("Admins can't act on other admins here.", 'admin_target');
    return u;
  }

  /** After the commit: access tokens denied, caches dropped. */
  private async endEverything(id: string, families: string[]) {
    await this.sessions.denyAccess(families);
    await this.profiles.invalidate(id);
  }

  // ---------- reports ----------

  reports(q: PageQuery & { status?: string; reason?: string }) {
    return this.cachedList('reports', q, () => this.loadReports(q));
  }

  private async loadReports(q: PageQuery & { status?: string; reason?: string }) {
    const { page, pageSize, offset } = paging(q);
    const where: SQL[] = [sql`TRUE`];
    if (q.status && q.status !== 'all') where.push(sql`r.status = ${q.status}::report_status`);
    if (q.reason) where.push(sql`r.reason = ${q.reason}::report_reason`);
    const filter = sql.join(where, sql` AND `);
    const order = sql.raw(`r.created_at ${q.order === 'asc' ? 'ASC' : 'DESC'}, r.id`);
    const rows = await this.db.execute<ReportRow>(sql`${REPORT_SELECT} WHERE ${filter} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${offset}`);
    const [{ n }] = (await this.db.execute<{ n: string }>(sql`SELECT count(*) AS n FROM reports r WHERE ${filter}`)).rows;
    return { items: rows.rows.map(toAdminReport), total: Number(n), page, pageSize };
  }

  /** dismiss / warn (a system notification) / suspend. One step, one audit row. */
  async resolve(actor: Actor, reportId: string, action: 'dismiss' | 'warn' | 'suspend', note: string, days: number | null = null) {
    const [r] = await this.db.select().from(reports).where(eq(reports.id, reportId));
    if (!r) throw new NotFoundException('Report not found.');
    if (r.status !== 'open') throw unprocessable('This report was already resolved.', 'resolved');
    if (action === 'suspend') await this.suspend(actor, r.reportedId, note, days);
    await this.db.transaction(async (tx) => {
      await tx
        .update(reports)
        .set({ status: action === 'dismiss' ? 'dismissed' : 'actioned', resolution: `${action}: ${note}`, reviewedBy: actor.id, reviewedAt: new Date() })
        .where(eq(reports.id, reportId));
      if (action === 'warn') {
        await tx.insert(notifications).values({ userId: r.reportedId, type: 'system', data: { kind: 'warning', note } });
      }
      await this.log(tx, actor, `admin.report_${action}`, r.reportedId, { reportId, note });
    });
    if (action === 'warn') await this.redis.invalidate(unreadKey(r.reportedId));
    await this.changed();
    const res = await this.db.execute<ReportRow>(sql`${REPORT_SELECT} WHERE r.id = ${reportId}`);
    return toAdminReport(res.rows[0]);
  }

  // ---------- university requests ----------

  universityRequests(q: PageQuery & { status?: string }) {
    return this.cachedList('requests', q, () => this.loadUniversityRequests(q));
  }

  private async loadUniversityRequests(q: PageQuery & { status?: string }) {
    const { page, pageSize, offset } = paging(q);
    const filter = q.status && q.status !== 'all' ? eq(universityRequests.status, q.status as 'open') : undefined;
    const items = await this.db
      .select()
      .from(universityRequests)
      .where(filter)
      .orderBy(q.order === 'asc' ? universityRequests.createdAt : sql`${universityRequests.createdAt} DESC`)
      .limit(pageSize)
      .offset(offset);
    const [{ n }] = await this.db.select({ n: sql<string>`count(*)` }).from(universityRequests).where(filter);
    return { items: items.map(toRequest), total: Number(n), page, pageSize };
  }

  async approveUniversity(actor: Actor, id: string, u: { slug: string; name: string; shortName: string; type: 'public' | 'private'; division: string; district: string; domains: string[] }) {
    const [req] = await this.db.select().from(universityRequests).where(eq(universityRequests.id, id));
    if (!req) throw new NotFoundException('Request not found.');
    if (req.status !== 'open') throw unprocessable('This request was already handled.', 'resolved');
    if (!DIVISIONS.includes(u.division as Division)) throw unprocessable('Unknown division.', 'division');
    if (!isDistrictOf(u.division as Division, u.district)) throw unprocessable(`${u.district} is not a district of that division.`, 'district');
    const domains = [...new Set(u.domains.map((d) => d.trim().toLowerCase()).filter(Boolean))];
    if (!domains.length || domains.some((d) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d))) throw unprocessable('Give at least one valid email domain.', 'domains');
    await this.db.transaction(async (tx) => {
      const added = await tx
        .insert(universities)
        .values({ slug: u.slug, name: u.name, shortName: u.shortName, type: u.type, division: u.division as Division, district: u.district, domains })
        .onConflictDoNothing()
        .returning({ slug: universities.slug });
      if (!added.length) throw unprocessable('A university with that slug or name already exists.', 'exists');
      await tx.update(universityRequests).set({ status: 'actioned' }).where(eq(universityRequests.id, id));
      await this.log(tx, actor, 'admin.university_add', u.slug, { requestId: id, domains }, 'university');
    });
    await this.changed();
    const [row] = await this.db.select().from(universityRequests).where(eq(universityRequests.id, id));
    return toRequest(row);
  }

  async rejectUniversity(actor: Actor, id: string) {
    const [row] = await this.db.transaction(async (tx) => {
      const out = await tx
        .update(universityRequests)
        .set({ status: 'dismissed' })
        .where(and(eq(universityRequests.id, id), eq(universityRequests.status, 'open')))
        .returning();
      if (!out.length) throw new NotFoundException('Open request not found.');
      await this.log(tx, actor, 'admin.university_reject', id, {}, 'university_request');
      return out;
    });
    await this.changed();
    return toRequest(row);
  }

  // ---------- audit ----------

  async auditLog(q: PageQuery & { action?: string; actorId?: string; targetId?: string }) {
    const { page, pageSize, offset } = paging(q, 50);
    const where: SQL[] = [sql`TRUE`];
    if (q.action) where.push(sql`a.action ILIKE ${`%${q.action.replace(/[%_\\]/g, (c) => `\\${c}`)}%`}`);
    if (q.actorId) where.push(sql`a.actor_id::text = ${q.actorId}`);
    if (q.targetId) where.push(sql`a.target_id = ${q.targetId}`);
    const filter = sql.join(where, sql` AND `);
    const order = sql.raw(`a.id ${q.order === 'asc' ? 'ASC' : 'DESC'}`);
    const rows = await this.db.execute<{
      id: string; actor_id: string | null; actor_name: string | null; actor_role: string | null; action: string;
      target_type: string | null; target_id: string | null; target_name: string | null; data: Record<string, unknown>; ip: string | null; created_at: string;
    }>(sql`
      SELECT a.id, a.actor_id, p.name AS actor_name, a.actor_role, a.action, a.target_type, a.target_id,
        coalesce(tp.name, tu.name) AS target_name, a.data, a.ip, a.created_at
      FROM audit_logs a LEFT JOIN profiles p ON p.user_id = a.actor_id
      -- Names for the plain-words log: the person or university the action was about.
      LEFT JOIN profiles tp ON a.target_type = 'user' AND tp.user_id::text = a.target_id
      LEFT JOIN universities tu ON a.target_type = 'university' AND tu.slug = a.target_id
      WHERE ${filter} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${offset}
    `);
    const [{ n }] = (await this.db.execute<{ n: string }>(sql`SELECT count(*) AS n FROM audit_logs a WHERE ${filter}`)).rows;
    return {
      items: rows.rows.map((r) => ({
        id: Number(r.id), actorId: r.actor_id, actorName: r.actor_name, actorRole: r.actor_role, action: r.action,
        targetType: r.target_type, targetId: r.target_id, targetName: r.target_name, data: r.data, ip: r.ip, createdAt: new Date(r.created_at).toISOString(),
      })),
      total: Number(n),
      page,
      pageSize,
    };
  }

  private log(tx: Tx, actor: Actor, action: string, targetId: string, data: Record<string, unknown>, targetType = 'user') {
    return this.audit.log({ actorId: actor.id, actorRole: 'admin', action, targetType, targetId, data, ip: actor.ip, userAgent: actor.userAgent }, tx);
  }
}

// ---------- rows → api shapes ----------

type UserRow = {
  id: string; email: string; role: 'user' | 'admin'; name: string; university: string | null; status: string;
  suspended_until: string | null; suspend_reason: string | null; deleted_at: string | null; hidden: boolean;
  verified: boolean; completion: number; open_reports: string; created_at: string; last_seen_at: string | null;
};

const USER_SELECT = sql`
  SELECT u.id, u.email, u.role, p.name, uni.short_name AS university, u.status, u.suspended_until, u.suspend_reason,
         u.deleted_at, (p.hidden_at IS NOT NULL) AS hidden, (u.email_verified_at IS NOT NULL) AS verified, p.completion,
         (SELECT count(*) FROM reports r WHERE r.reported_id = u.id AND r.status = 'open') AS open_reports,
         u.created_at, u.last_seen_at
  FROM users u JOIN profiles p ON p.user_id = u.id LEFT JOIN universities uni ON uni.slug = p.university_slug
`;

const iso = (x: string | Date | null) => (x ? new Date(x).toISOString() : null);

function toAdminUser(r: UserRow) {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    university: r.university,
    status: r.deleted_at ? 'deleted' : r.status === 'suspended' ? 'suspended' : 'active',
    suspendedUntil: iso(r.suspended_until),
    suspendReason: r.suspend_reason,
    deletedAt: iso(r.deleted_at),
    hidden: r.hidden,
    verified: r.verified,
    completion: Number(r.completion),
    openReports: Number(r.open_reports),
    createdAt: iso(r.created_at)!,
    lastSeenAt: iso(r.last_seen_at),
  };
}

type ReportRow = {
  id: string; reason: string; details: string | null; message_copy: string | null; status: string; resolution: string | null;
  created_at: string; reviewed_at: string | null; reviewed_by: string | null; reporter_id: string; reporter_name: string;
  reported_id: string; reported_name: string; reported_email: string; reported_status: string; reported_deleted: boolean;
  reported_hidden: boolean; recent: string;
};

const REPORT_SELECT = sql`
  SELECT r.id, r.reason, r.details, r.message_copy, r.status, r.resolution, r.created_at, r.reviewed_at,
         rv.name AS reviewed_by, r.reporter_id, rp.name AS reporter_name, r.reported_id, dp.name AS reported_name,
         du.email AS reported_email, du.status AS reported_status, (du.deleted_at IS NOT NULL) AS reported_deleted,
         (dp.hidden_at IS NOT NULL) AS reported_hidden,
         (SELECT count(DISTINCT x.reporter_id) FROM reports x WHERE x.reported_id = r.reported_id AND x.status = 'open'
            AND x.created_at > now() - interval '24 hours') AS recent
  FROM reports r
  JOIN profiles rp ON rp.user_id = r.reporter_id
  JOIN profiles dp ON dp.user_id = r.reported_id
  JOIN users du ON du.id = r.reported_id
  LEFT JOIN profiles rv ON rv.user_id = r.reviewed_by
`;

function toAdminReport(r: ReportRow) {
  return {
    id: r.id,
    reason: r.reason,
    details: r.details,
    messageCopy: r.message_copy,
    status: r.status,
    resolution: r.resolution,
    createdAt: iso(r.created_at)!,
    reviewedAt: iso(r.reviewed_at),
    reviewedBy: r.reviewed_by,
    reporter: { id: r.reporter_id, name: r.reporter_name },
    reported: {
      id: r.reported_id,
      name: r.reported_name,
      email: r.reported_email,
      status: r.reported_deleted ? 'deleted' : r.reported_status,
      hidden: r.reported_hidden,
    },
    recentReporters: Number(r.recent),
  };
}

const toRequest = (r: typeof universityRequests.$inferSelect) => ({
  id: r.id,
  email: r.email,
  domain: r.domain,
  universityName: r.universityName,
  status: r.status,
  createdAt: r.createdAt.toISOString(),
});

function paging(q: PageQuery, defaultSize = 20) {
  const pageSize = Math.min(Math.max(Math.trunc(q.pageSize ?? defaultSize) || defaultSize, 1), 100);
  const page = Math.max(Math.trunc(q.page ?? 1) || 1, 1);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

const unprocessable = (message: string, code: string) => new UnprocessableEntityException({ message, code });

