// C4 part B verification list (docs/plan.md): contacts on a match (D-029), reports and auto-hide,
// admin-only routes, suspend/soft delete end sessions, restore within 30 days, the scheduler's
// jobs are safe to run twice, and anonymising after 30 days.
import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { SessionsService } from '../src/auth/sessions.service';
import { dhakaToday } from '../src/common/dhaka-time';
import { CoreModule } from '../src/core.module';
import { auditLogs, jobRuns, notifications, photos, profiles, reports, uploads, users } from '../src/db/schema';
import { SchedulerModule } from '../src/scheduler/scheduler.module';
import { SchedulerService } from '../src/scheduler/scheduler.service';
import { CloudinaryService } from '../src/uploads/cloudinary.service';
import { bootApp, nextIp, resetDb, resetRedis, testDb } from './helpers';

const { db, pool } = testDb();
let app: INestApplication;
let scheduler: SchedulerService;
let schedulerApp: { close(): Promise<void> };
const destroyed: string[] = [];
const api = () => request(app.getHttpServer());

type U = { id: string; cookie: string; refresh: string };
type Opts = Partial<typeof profiles.$inferInsert>;

function dobForAge(years: number): string {
  const [y, m, d] = dhakaToday().split('-').map(Number);
  return new Date(Date.UTC(y - years, m - 1, d - 3)).toISOString().slice(0, 10);
}

let n = 0;
/** A verified, listable user with a photo and a real session (so revoking it can be checked). */
async function make(o: Opts = {}, role: 'user' | 'admin' = 'user'): Promise<U> {
  const [{ id }] = await db
    .insert(users)
    .values({ email: `s${++n}@du.ac.bd`, passwordHash: 'x', emailVerifiedAt: new Date(), role })
    .returning({ id: users.id });
  await db.insert(profiles).values({
    userId: id,
    name: `Person ${n}`,
    dob: dobForAge(22),
    gender: 'woman',
    interestedIn: ['man'],
    ageMin: 20,
    ageMax: 25,
    objectives: ['long_term'],
    universitySlug: 'du',
    division: 'dhaka',
    district: 'Dhaka',
    locationScope: 'anywhere',
    completion: 80,
    ...o,
  });
  const [up] = await db
    .insert(uploads)
    .values({ userId: id, kind: 'photo', publicId: `onlyyou-test/${id}`, status: 'ready' })
    .returning({ id: uploads.id });
  await db.insert(photos).values({ userId: id, uploadId: up.id, position: 0 });
  const t = await app.get(SessionsService).start({ id, role });
  return { id, cookie: `oy_at=${t.access}`, refresh: t.refresh };
}
const man = (o: Opts = {}) => make({ gender: 'man', interestedIn: ['woman'], ...o });
const admin = () => make({}, 'admin');

const shoot = (from: U, to: U) => api().post(`/api/interests/${to.id}`).set('Cookie', from.cookie).send({}).expect(200);
const view = (viewer: U, target: U) => api().get(`/api/users/${target.id}`).set('Cookie', viewer.cookie);
const report = (from: U, to: U, reason = 'fake_profile') =>
  api().post('/api/reports').set('Cookie', from.cookie).set('X-Forwarded-For', nextIp()).send({ userId: to.id, reason });

beforeAll(async () => {
  await resetDb(db);
  await resetRedis();
  app = await bootApp();
  const mod = await Test.createTestingModule({ imports: [CoreModule, SchedulerModule] }).compile();
  mod.useLogger(['error']);
  const ctx = await mod.init();
  schedulerApp = ctx;
  scheduler = ctx.get(SchedulerService);
  jest.spyOn(ctx.get(CloudinaryService), 'destroy').mockImplementation(async (id: string): Promise<boolean> => {
    destroyed.push(id);
    return true;
  });
  await db.execute(sql`
    INSERT INTO universities (slug, name, short_name, type, division, district, domains)
    VALUES ('du', 'University of Dhaka', 'DU', 'public', 'dhaka', 'Dhaka', '{du.ac.bd}') ON CONFLICT DO NOTHING`);
}, 60_000);

afterAll(async () => {
  await schedulerApp?.close();
  await app?.close();
  await pool.end();
});

describe('contacts on a match (D-029)', () => {
  it('a match always sees phone, email and socials; a stranger or admirer does not', async () => {
    const her = await make({ phone: '01712345678', instagram: 'her.insta', telegram: 'her_tg', socialVisibility: 'only_me' });
    const him = await man();
    const stranger = await man();

    await shoot(her, him); // him: admirer of her
    for (const v of [stranger, him]) {
      const b = (await view(v, her).expect(200)).body.profile;
      for (const k of ['phone', 'email', 'instagram', 'telegram']) expect(b).not.toHaveProperty(k);
    }

    await shoot(him, her); // mutual
    const b = (await view(him, her).expect(200)).body.profile;
    expect(b.phone).toBe('01712345678');
    expect(b.email).toMatch(/@du\.ac\.bd$/);
    expect(b.instagram).toBe('her.insta');
    expect(b.telegram).toBe('her_tg');
    expect(b.photoMode).toBe('clear');
  });

  it('handles are cleaned up and checked; blind date stays blurred after a match', async () => {
    const her = await make({ objectives: ['blind_date'] });
    const him = await man({ objectives: ['blind_date'] });
    // Shots need a complete profile; the edit below recomputes her ring from real fields.
    await shoot(her, him);
    await shoot(him, her);
    const res = await api()
      .patch('/api/me/profile')
      .set('Cookie', her.cookie)
      .send({ whatsapp: '01712-345678', instagram: 'https://www.instagram.com/her.name/', telegram: '@her_name', snapchat: '' })
      .expect(200);
    expect(res.body).toMatchObject({ whatsapp: '+8801712345678', instagram: 'her.name', telegram: 'her_name', snapchat: null });
    const bad = await api().patch('/api/me/profile').set('Cookie', her.cookie).send({ telegram: 'ab' }).expect(400);
    expect(JSON.stringify(bad.body)).toMatch(/telegram/);

    const b = (await view(him, her).expect(200)).body.profile;
    expect(b.photoMode).toBe('blurred');
    expect(b.whatsapp).toBe('+8801712345678');
  });
});

describe('reports', () => {
  it('3 distinct reporters in 24 h hide the profile and tell the admins; repeats and self are refused', async () => {
    const boss = await admin();
    const bad = await man();
    const [a, b, c] = [await make(), await make(), await make()];

    expect((await report(a, bad).expect(200)).body).toEqual({ reported: true, already: false });
    expect((await report(a, bad, 'spam').expect(200)).body).toEqual({ reported: true, already: true });
    await report(a, a).expect(422);
    await report(b, bad).expect(200);
    let [p] = await db.select().from(profiles).where(eq(profiles.userId, bad.id));
    expect(p.hiddenAt).toBeNull();

    await report(c, bad).expect(200);
    [p] = await db.select().from(profiles).where(eq(profiles.userId, bad.id));
    expect(p.hiddenAt).not.toBeNull();
    const note = await db.select().from(notifications).where(and(eq(notifications.userId, boss.id), eq(notifications.type, 'system')));
    expect(note).toHaveLength(1);
    await view(a, bad).expect(404);
    const audit = await db.select().from(auditLogs).where(eq(auditLogs.action, 'report.auto_hide'));
    expect(audit).toHaveLength(1);

    // The admin sees it in the queue and can lift the hide.
    const queue = (await api().get('/api/admin/reports').set('Cookie', boss.cookie).expect(200)).body;
    expect(queue.total).toBe(3);
    expect(queue.items[0]).toMatchObject({ reported: { id: bad.id, hidden: true }, recentReporters: 3 });
    await api().post(`/api/admin/users/${bad.id}/unhide`).set('Cookie', boss.cookie).send({}).expect(200);
    await view(a, bad).expect(200);
    const res = await api()
      .post(`/api/admin/reports/${queue.items[0].id}/resolve`)
      .set('Cookie', boss.cookie)
      .send({ action: 'warn', note: 'Please keep it kind.' })
      .expect(200);
    expect(res.body.status).toBe('actioned');
    expect(await db.select().from(notifications).where(and(eq(notifications.userId, bad.id), eq(notifications.type, 'system')))).toHaveLength(1);
  });
});

describe('admin', () => {
  const ROUTES: [string, string][] = [
    ['get', '/api/admin/stats'],
    ['get', '/api/admin/users'],
    ['get', '/api/admin/reports'],
    ['get', '/api/admin/university-requests'],
    ['get', '/api/admin/audit'],
    ['post', '/api/admin/users/00000000-0000-4000-8000-000000000000/suspend'],
    ['post', '/api/admin/users/00000000-0000-4000-8000-000000000000/unsuspend'],
    ['post', '/api/admin/users/00000000-0000-4000-8000-000000000000/delete'],
    ['post', '/api/admin/users/00000000-0000-4000-8000-000000000000/restore'],
    ['post', '/api/admin/users/00000000-0000-4000-8000-000000000000/unhide'],
    ['post', '/api/admin/reports/00000000-0000-4000-8000-000000000000/resolve'],
    ['post', '/api/admin/university-requests/00000000-0000-4000-8000-000000000000/approve'],
    ['post', '/api/admin/university-requests/00000000-0000-4000-8000-000000000000/reject'],
  ];

  it('every /admin route is 403 for a user and 401 signed out', async () => {
    const u = await make();
    for (const [method, path] of ROUTES) {
      await (api() as unknown as Record<string, (p: string) => request.Test>)[method](path).set('Cookie', u.cookie).send({}).expect(403);
      await (api() as unknown as Record<string, (p: string) => request.Test>)[method](path).send({}).expect(401);
    }
  });

  it('suspend: sessions end at once, the user leaves lists, audit commits with it; lift brings them back', async () => {
    const boss = await admin();
    const bad = await man();
    const viewer = await make();
    await view(viewer, bad).expect(200);

    const res = await api()
      .post(`/api/admin/users/${bad.id}/suspend`)
      .set('Cookie', boss.cookie)
      .send({ reason: 'Fake photos', days: 7 })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'suspended', suspendReason: 'Fake photos' });
    await api().get('/api/me/profile').set('Cookie', bad.cookie).expect(401);
    await api().post('/api/auth/refresh').set('Cookie', `oy_rt=${bad.refresh}`).send({}).expect(401);
    await view(viewer, bad).expect(404);
    expect(await db.select().from(auditLogs).where(and(eq(auditLogs.action, 'admin.user_suspend'), eq(auditLogs.targetId, bad.id)))).toHaveLength(1);

    // Admins can't act on admins or themselves.
    await api().post(`/api/admin/users/${boss.id}/suspend`).set('Cookie', boss.cookie).send({ reason: 'test it', days: 1 }).expect(422);

    // The timed suspension ends: the scheduler lifts it once, even when run twice.
    await db.update(users).set({ suspendedUntil: sql`now() - interval '1 second'` }).where(eq(users.id, bad.id));
    expect(await scheduler.runOnce('lift-suspensions', 'lift-suspensions:test', () => scheduler.liftSuspensions())).toEqual({ lifted: 1 });
    expect(await scheduler.runOnce('lift-suspensions', 'lift-suspensions:test', () => scheduler.liftSuspensions())).toBeNull();
    await view(viewer, bad).expect(200);
    expect(await db.select().from(auditLogs).where(eq(auditLogs.action, 'system.suspension_lifted'))).toHaveLength(1);
  });

  it('auto suspend: 5 reporters in a week suspend and log out; the lift notifies and opens Discover', async () => {
    const bad = await man();
    const reporters = [await make(), await make(), await make(), await make(), await make()];
    await db.insert(reports).values(reporters.map((r) => ({ reporterId: r.id, reportedId: bad.id, reason: 'harassment' as const })));

    expect(await scheduler.runOnce('auto-suspend', 'auto-suspend:test', () => scheduler.autoSuspend())).toEqual({ suspended: 1 });
    expect(await scheduler.runOnce('auto-suspend', 'auto-suspend:test', () => scheduler.autoSuspend())).toBeNull();
    const [u] = await db.select().from(users).where(eq(users.id, bad.id));
    expect(u.status).toBe('suspended');
    expect(u.suspendedUntil!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    await api().get('/api/me/profile').set('Cookie', bad.cookie).expect(401);
    expect(await db.select().from(auditLogs).where(and(eq(auditLogs.action, 'system.auto_suspend'), eq(auditLogs.targetId, bad.id)))).toHaveLength(1);

    // Withdrawal: the time is up, they're back with a notification that links to Discover…
    await db.update(users).set({ suspendedUntil: sql`now() - interval '1 second'` }).where(eq(users.id, bad.id));
    expect((await scheduler.liftSuspensions()).lifted).toBe(1);
    const [note] = await db.select().from(notifications).where(and(eq(notifications.userId, bad.id), eq(notifications.type, 'system')));
    expect(note.data).toEqual({ kind: 'suspension_lifted', link: '/discover' });
    // …and the same (still open) reports don't suspend them again.
    expect(await scheduler.autoSuspend()).toEqual({ suspended: 0 });
  });

  it('nudges: people away get one link per kind (Discover / Edit profile), once a week; the badge updates', async () => {
    const away = new Date(Date.now() - 5 * 86_400_000);
    const ready = await man();
    const admired = await man();
    const unfinished = await man({ completion: 30 });
    await shoot(await make(), admired);
    for (const p of [ready, admired, unfinished]) await db.update(users).set({ lastSeenAt: away, createdAt: away }).where(eq(users.id, p.id));
    const t = await app.get(SessionsService).start({ id: ready.id, role: 'user' });
    const cookie = `oy_at=${t.access}`;
    // Cached at 0 first: the nudge must drop the cached badge.
    expect((await api().get('/api/notifications/unread-count').set('Cookie', cookie).expect(200)).body).toEqual({ count: 0 });

    const out = await scheduler.runOnce('nudges', 'nudges:test', () => scheduler.nudges());
    expect(out).toEqual({ pending_admirers: 1, missing_partners: 1, complete_profile: 1 });
    expect(await scheduler.nudges()).toEqual({ pending_admirers: 0, missing_partners: 0, complete_profile: 0 });

    expect((await api().get('/api/notifications/unread-count').set('Cookie', cookie).expect(200)).body).toEqual({ count: 1 });
    const [item] = (await api().get('/api/notifications').set('Cookie', cookie).expect(200)).body.items;
    expect(item).toMatchObject({ type: 'system', data: { kind: 'missing_partners', link: '/discover' } });
    expect(item.data.count).toBeGreaterThan(0);
    const kinds = async (id: string) =>
      (await db.select().from(notifications).where(and(eq(notifications.userId, id), eq(notifications.type, 'system')))).map((x) => x.data);
    expect(await kinds(admired.id)).toEqual([{ kind: 'pending_admirers', link: '/discover', count: 1 }]);
    expect(await kinds(unfinished.id)).toEqual([{ kind: 'complete_profile', link: '/me/edit', count: 30 }]);
  });

  it('soft delete hides and logs out; restore works within 30 days, not after', async () => {
    const boss = await admin();
    const gone = await man();
    const viewer = await make();
    await api().post(`/api/admin/users/${gone.id}/delete`).set('Cookie', boss.cookie).send({ reason: 'Asked to leave' }).expect(200);
    await api().get('/api/me/profile').set('Cookie', gone.cookie).expect(401);
    await view(viewer, gone).expect(404);

    const back = await api().post(`/api/admin/users/${gone.id}/restore`).set('Cookie', boss.cookie).send({}).expect(200);
    expect(back.body.status).toBe('active');
    await view(viewer, gone).expect(200);

    await api().post(`/api/admin/users/${gone.id}/delete`).set('Cookie', boss.cookie).send({ reason: 'Asked again' }).expect(200);
    await db.update(users).set({ deletedAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(users.id, gone.id));
    const late = await api().post(`/api/admin/users/${gone.id}/restore`).set('Cookie', boss.cookie).send({}).expect(422);
    expect(late.body.code).toBe('too_late');
  });

  it('stats and lists answer; users can be searched and sorted', async () => {
    const boss = await admin();
    await make({ name: 'Findable Person' });
    const stats = (await api().get('/api/admin/stats').set('Cookie', boss.cookie).expect(200)).body;
    expect(stats.totals.users).toBeGreaterThan(0);
    expect(stats.perDay).toHaveLength(30);
    const found = (await api().get('/api/admin/users?q=findable&sort=name&order=asc').set('Cookie', boss.cookie).expect(200)).body;
    expect(found.items.map((u: { name: string }) => u.name)).toEqual(['Findable Person']);
    await api().get('/api/admin/users?pageSize=500').set('Cookie', boss.cookie).expect(400);
  });
});

describe('admins stay out of the member app; the audit log covers member actions', () => {
  it('an admin gets 403 members_only on member routes, but keeps notifications', async () => {
    const a = await admin();
    const u = await make();
    const MEMBER: [string, string][] = [
      ['get', '/api/discover?objective=long_term'],
      ['get', '/api/me/profile'],
      ['patch', '/api/me/settings'],
      ['get', `/api/users/${u.id}`],
      ['post', `/api/interests/${u.id}`],
      ['get', '/api/matches'],
      ['post', `/api/blocks/${u.id}`],
      ['post', '/api/match/best'],
      ['post', '/api/uploads/sign'],
      ['post', '/api/reports'],
      ['get', '/api/chats'],
      ['post', '/api/realtime/ticket'],
    ];
    for (const [method, path] of MEMBER) {
      const res = await (api() as unknown as Record<string, (p: string) => request.Test>)[method](path).set('Cookie', a.cookie).send({});
      expect([path, res.status, res.body.code]).toEqual([path, 403, 'members_only']);
    }
    await api().get('/api/notifications/unread-count').set('Cookie', a.cookie).expect(200);
    await api().get('/api/admin/stats').set('Cookie', a.cookie).expect(200);
  });

  it('shots, matches, unmatch and block are audited; so are refused requests, once a minute', async () => {
    const x = await man();
    const y = await make();
    await shoot(x, y);
    const back = await shoot(y, x);
    expect(back.body.matched).toBe(true);
    const matchId = back.body.matchId as string;
    await api().delete(`/api/matches/${matchId}`).set('Cookie', x.cookie).expect(204);
    await api().post(`/api/blocks/${y.id}`).set('Cookie', x.cookie).expect(204);

    const rows = await db.select().from(auditLogs).where(sql`${auditLogs.actorId} IN (${x.id}, ${y.id})`);
    const seen = rows.map((r) => [r.action, r.actorId === x.id ? 'x' : 'y', r.targetId]);
    expect(seen).toEqual(
      expect.arrayContaining([
        ['shot.sent', 'x', y.id],
        ['shot.sent', 'y', x.id],
        ['match.created', 'y', matchId],
        ['match.ended', 'x', matchId],
        ['user.blocked', 'x', y.id],
      ]),
    );
    expect(rows.find((r) => r.action === 'shot.sent')?.ip).toBeTruthy();

    // A refused request (an admin on a member route) is audited once, however often it repeats.
    const a = await admin();
    for (let i = 0; i < 3; i++) await api().get('/api/chats').set('Cookie', a.cookie).expect(403);
    // Written after the answer is sent: give it a moment.
    const failedRows = () =>
      db.select().from(auditLogs).where(and(eq(auditLogs.actorId, a.id), eq(auditLogs.action, 'api.request_failed')));
    for (let i = 0; i < 30 && (await failedRows()).length === 0; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 500));
    const failed = await failedRows();
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ targetType: 'route', targetId: 'GET /api/chats', data: { status: 403, code: 'members_only' } });
  });
});

describe('scheduler', () => {
  it('anonymises accounts deleted 30+ days ago, once, and removes their photos', async () => {
    const old = await man({ phone: '01812345678', instagram: 'old.me', bio: 'hello' });
    await db.update(users).set({ deletedAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(users.id, old.id));
    const first = await scheduler.runOnce('hard-delete', 'hard-delete:test', () => scheduler.hardDelete());
    expect(first!.photos).toBeGreaterThanOrEqual(1);
    expect(first!.anonymised).toBeGreaterThanOrEqual(1);
    expect(await scheduler.runOnce('hard-delete', 'hard-delete:test', () => scheduler.hardDelete())).toBeNull();
    expect((await scheduler.hardDelete()).anonymised).toBe(0); // already anonymised: nothing left to do

    const [u] = await db.select().from(users).where(eq(users.id, old.id));
    expect(u.email).toBe(`deleted+${old.id}@onlyyou.invalid`);
    const [p] = await db.select().from(profiles).where(eq(profiles.userId, old.id));
    expect(p).toMatchObject({ name: 'Deleted user', phone: null, instagram: null, bio: null });
    expect(await db.select().from(photos).where(eq(photos.userId, old.id))).toHaveLength(0);
    expect(destroyed).toContain(`onlyyou-test/${old.id}`);
  });

  it('a failed run can be retried; orphan uploads, stats and purge each run once', async () => {
    let calls = 0;
    const boom = () => {
      calls++;
      return Promise.reject(new Error('boom'));
    };
    expect(await scheduler.runOnce('t', 't:1', boom)).toBeNull();
    expect(await scheduler.runOnce('t', 't:1', async () => 'ok')).toBe('ok');
    expect(calls).toBe(1);
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.runKey, 't:1'));
    expect(row).toMatchObject({ status: 'done', attempts: 2 });

    const u = await make();
    await db.insert(uploads).values({ userId: u.id, kind: 'photo', publicId: 'onlyyou-test/orphan', status: 'pending', createdAt: new Date(Date.now() - 2 * 86_400_000) });
    expect(await scheduler.runOnce('cleanup-orphan-uploads', 'orphans:test', () => scheduler.cleanupOrphanUploads())).toEqual({ removed: 1 });
    expect(await scheduler.runOnce('cleanup-orphan-uploads', 'orphans:test', () => scheduler.cleanupOrphanUploads())).toBeNull();
    expect(destroyed).toContain('onlyyou-test/orphan');

    expect(await scheduler.runOnce('stats-snapshot', 'stats:test', () => scheduler.statsSnapshot())).toEqual({ day: dhakaToday() });
    const snap = await db.execute<{ users: number }>(sql`SELECT users FROM daily_stats WHERE day = ${dhakaToday()}::date`);
    expect(Number(snap.rows[0].users)).toBeGreaterThan(0);
    expect(await scheduler.runOnce('purge', 'purge:test', () => scheduler.purge())).toMatchObject({ otps: 0 });
    expect(await scheduler.runOnce('purge', 'purge:test', () => scheduler.purge())).toBeNull();
  });
});
