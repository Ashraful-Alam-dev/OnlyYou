// C3 part B verification list (docs/plan.md): discover filters both ways (gender, age, hide my
// campus, location `must`), keyset paging under inserts, simultaneous mutual shots, 20 shots a
// day, block hides everywhere, notifications.
import { INestApplication } from '@nestjs/common';
import { and, count, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { signAccessToken } from '../src/auth/tokens';
import { dhakaToday } from '../src/common/dhaka-time';
import { matches, notifications, photos, profiles, uploads, users } from '../src/db/schema';
import { bootApp, resetDb, resetRedis, testDb } from './helpers';

const { db, pool } = testDb();
let app: INestApplication;
const api = () => request(app.getHttpServer());

type U = { id: string; cookie: string };
type ProfileInsert = Partial<typeof profiles.$inferInsert>;
type Opts = ProfileInsert & { photo?: boolean };

function dobForAge(years: number): string {
  const [y, m, d] = dhakaToday().split('-').map(Number);
  return new Date(Date.UTC(y - years, m - 1, d - 3)).toISOString().slice(0, 10);
}

let n = 0;
/** Many listable users in 3 statements (one now() for all: the user id breaks the created_at tie). */
async function makeMany(count: number, o: Opts = {}): Promise<U[]> {
  const { photo = true, ...profile } = o;
  const rows = await db
    .insert(users)
    .values(Array.from({ length: count }, () => ({ email: `d${++n}@du.ac.bd`, passwordHash: 'x', emailVerifiedAt: new Date() })))
    .returning({ id: users.id });
  await db.insert(profiles).values(
    rows.map(({ id }, i) => ({
      userId: id,
      name: `Person ${n - count + i + 1}`,
      dob: dobForAge(22),
      gender: 'woman' as const,
      interestedIn: ['man' as const],
      objectives: ['long_term' as const],
      universitySlug: 'du',
      department: 'CSE',
      division: 'dhaka' as const,
      district: 'Dhaka',
      locationScope: 'anywhere' as const,
      completion: 80,
      ...profile,
    })),
  );
  if (photo) {
    const ups = await db
      .insert(uploads)
      .values(rows.map(({ id }) => ({ userId: id, kind: 'photo' as const, publicId: `onlyyou-test/${id}`, status: 'ready' as const })))
      .returning({ id: uploads.id, userId: uploads.userId });
    await db.insert(photos).values(ups.map((u) => ({ userId: u.userId, uploadId: u.id, position: 0 })));
  }
  return Promise.all(
    rows.map(async ({ id }) => ({
      id,
      cookie: `oy_at=${await signAccessToken(process.env.JWT_ACCESS_SECRET!, { sub: id, role: 'user', sid: randomUUID() }, 900)}`,
    })),
  );
}
const make = async (o: Opts = {}) => (await makeMany(1, o))[0];
/** The usual viewer: a 22-year-old man into women aged 20–25. */
const viewer = (o: Opts = {}) => make({ gender: 'man', interestedIn: ['woman'], ageMin: 20, ageMax: 25, ...o });

const get = (u: U, path: string) => api().get(`/api${path}`).set('Cookie', u.cookie);
const post = (u: U, path: string, body?: object) => api().post(`/api${path}`).set('Cookie', u.cookie).send(body);
const del = (u: U, path: string) => api().delete(`/api${path}`).set('Cookie', u.cookie);
/** limit=50 skips the first-page cache, so each test sees the database as it is. */
const ids = async (u: U, q = '') => ((await get(u, `/discover?limit=50${q}`).expect(200)).body.items as { id: string }[]).map((c) => c.id);

beforeAll(async () => {
  app = await bootApp();
});
beforeEach(async () => {
  await resetDb(db);
  await resetRedis();
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('discover filters', () => {
  it('gender, age and the rest hold both ways', async () => {
    const me = await viewer();
    const ok = await make();
    const hidden = await Promise.all([
      make({ interestedIn: ['woman'] }), // she isn't into men
      make({ gender: 'man', interestedIn: ['man'] }), // not what I want
      make({ dob: dobForAge(28) }), // older than my max
      make({ ageMin: 25, ageMax: 30 }), // I'm younger than her min
      make({ completion: 50 }),
      make({ photo: false }),
      make({ pausedAt: new Date() }),
      make({ hiddenAt: new Date() }),
      make({ objectives: ['casual'] }),
    ]);
    const list = await ids(me);
    expect(list).toEqual([ok.id]);
    expect(list).not.toContain(me.id);
    for (const h of hidden) expect(list).not.toContain(h.id);
    // The casual one is on the casual tab.
    expect(await ids(me, '&objective=casual')).toEqual([hidden[8].id]);

    const card = (await get(me, '/discover?limit=50').expect(200)).body.items[0];
    expect(card).toMatchObject({ id: ok.id, age: 22, university: 'DU', shot: false, admirer: false, photoMode: 'clear' });
    expect(card.photo).toContain('res.cloudinary.com');
    expect(card).not.toHaveProperty('phone');
    expect(card).not.toHaveProperty('dob');
  });

  it('hide my campus works both ways, by department or university', async () => {
    const me = await viewer({ hideCampus: 'my_department', department: 'CSE' });
    const sameDept = await make({ department: 'cse' });
    const otherDept = await make({ department: 'EEE' });
    const otherUni = await make({ universitySlug: 'buet', department: 'CSE' });
    const hidesHerUni = await make({ department: 'Law', hideCampus: 'my_university' });
    const mine = await ids(me);
    expect(new Set(mine)).toEqual(new Set([otherDept.id, otherUni.id]));
    expect(mine).not.toContain(sameDept.id);
    // The other way round: she hides her department (and another her university) from a DU physics man.
    const she = await make({ department: 'Physics', hideCampus: 'my_department' });
    const physicsMan = await viewer({ department: 'PHYSICS' });
    const his = await ids(physicsMan);
    expect(his).not.toContain(she.id);
    expect(his).not.toContain(hidesHerUni.id);
    expect(his).toEqual(expect.arrayContaining([sameDept.id, otherDept.id, otherUni.id]));
  });

  it('location `must` filters both ways; `high` adds a Near you row', async () => {
    const me = await viewer({ locationScope: 'same_division', locationPriority: 'must' });
    const dhaka = await make();
    const sylhet = await make({ division: 'sylhet', district: 'Sylhet' });
    expect(await ids(me)).toEqual([dhaka.id]);
    // She is in Sylhet and only wants Sylhet: a Dhaka man with `anywhere` still can't see her.
    const strict = await make({ division: 'sylhet', district: 'Sylhet', locationScope: 'same_division', locationPriority: 'must' });
    const relaxed = await viewer();
    const seen = await ids(relaxed);
    expect(seen).toContain(sylhet.id);
    expect(seen).not.toContain(strict.id);

    const high = await viewer({ locationScope: 'same_district', locationPriority: 'high' });
    const page = (await get(high, '/discover').expect(200)).body;
    expect(page.nearYou.map((c: { id: string }) => c.id)).toEqual([dhaka.id]);
    expect(page.items.map((c: { id: string }) => c.id)).toContain(sylhet.id);
    expect(await ids(high, '&near=division')).toEqual([dhaka.id]);
  });

  it('an unfinished profile cannot browse; a bad cursor is a 400', async () => {
    const me = await viewer({ completion: 40 });
    const res = await get(me, '/discover').expect(422);
    expect(res.body.code).toBe('profile_incomplete');
    const ok = await viewer();
    await get(ok, '/discover?cursor=bm9wZQ').expect(400);
    await get(ok, '/discover?near=moon').expect(400);
  });
});

describe('cursor paging', () => {
  it('100 users paged with 20 inserts in between: no duplicates, no gaps', async () => {
    const me = await viewer();
    // Four batches with different created_at; inside a batch the id breaks the tie.
    const original = [...(await makeMany(25)), ...(await makeMany(25)), ...(await makeMany(25)), ...(await makeMany(25))];
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const q: string = cursor ? `&cursor=${cursor}` : '';
      const res = await get(me, `/discover?limit=20${q}`).expect(200);
      seen.push(...res.body.items.map((c: { id: string }) => c.id));
      cursor = res.body.nextCursor;
      if (pages < 4) await makeMany(5); // 20 new sign-ups while scrolling
      pages++;
    } while (cursor);
    expect(pages).toBe(5);
    expect(seen).toHaveLength(100);
    expect(new Set(seen)).toEqual(new Set(original.map((u) => u.id)));
  }, 60_000);
});

describe('shots and matches', () => {
  it('two simultaneous mutual shots make exactly one match', async () => {
    for (let i = 0; i < 5; i++) {
      const x = await viewer();
      const y = await make();
      const [a, b] = await Promise.all([post(x, `/interests/${y.id}`).expect(200), post(y, `/interests/${x.id}`).expect(200)]);
      expect([a.body.matched, b.body.matched].filter(Boolean).length).toBeGreaterThanOrEqual(1);
      const [{ c }] = await db.select({ c: count() }).from(matches).where(eq(matches.userA, x.id < y.id ? x.id : y.id));
      expect(c).toBe(1);
      const notes = await db.select().from(notifications).where(eq(notifications.type, 'match'));
      expect(notes.filter((m) => [x.id, y.id].includes(m.userId))).toHaveLength(2);
    }
  });

  it('a shot names the sender; repeats are free; the 21st is a 429', async () => {
    const me = await viewer();
    const targets = await makeMany(21);
    // One insert gives all 21 the same created_at; make the first the newest so it is on page 1 of 20.
    await db.update(profiles).set({ createdAt: sql`now() + interval '1 second'` }).where(eq(profiles.userId, targets[0].id));
    const first = await post(me, `/interests/${targets[0].id}`).expect(200);
    expect(first.body).toEqual({ matched: false, matchId: null, shotsLeft: 19 });
    // She sees who shot (D-025), can open the profile, and the bell counts it.
    const bell = await get(targets[0], '/notifications').expect(200);
    expect(bell.body.items[0]).toMatchObject({ type: 'interest', read: false, actor: { id: me.id, name: expect.any(String) } });
    expect((await get(targets[0], '/notifications/unread-count').expect(200)).body.count).toBe(1);
    const view = await get(targets[0], `/users/${me.id}`).expect(200);
    expect(view.body.relation).toBe('admirer');
    expect((await post(targets[0], '/notifications/read', {}).expect(200)).body.count).toBe(0);
    // The card now says I shot (the cached first page was dropped).
    const card = (await get(me, '/discover').expect(200)).body.items.find((c: { id: string }) => c.id === targets[0].id);
    expect(card.shot).toBe(true);

    await post(me, `/interests/${targets[0].id}`).expect(200); // repeat: no quota used
    for (const t of targets.slice(1, 20)) await post(me, `/interests/${t.id}`).expect(200);
    const res = await post(me, `/interests/${targets[20].id}`).expect(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect((await get(me, '/interests/left').expect(200)).body.shotsLeft).toBe(0);
  }, 120_000);

  it('cannot shoot yourself or a missing profile', async () => {
    const me = await viewer();
    await post(me, `/interests/${me.id}`).expect(422);
    await post(me, `/interests/${randomUUID()}`).expect(404);
  });

  it('unmatch ends the match and both can start over', async () => {
    const x = await viewer();
    const y = await make();
    await post(x, `/interests/${y.id}`).expect(200);
    const m = await post(y, `/interests/${x.id}`).expect(200);
    expect(m.body.matched).toBe(true);
    expect((await get(x, '/matches').expect(200)).body.items[0]).toMatchObject({ matchId: m.body.matchId, user: { id: y.id } });
    await del(x, `/matches/${m.body.matchId}`).expect(204);
    expect((await get(x, '/matches').expect(200)).body.items).toHaveLength(0);
    await del(y, `/matches/${m.body.matchId}`).expect(404);
    await post(x, `/interests/${y.id}`).expect(200);
    const again = await post(y, `/interests/${x.id}`).expect(200);
    expect(again.body).toMatchObject({ matched: true, matchId: m.body.matchId });
  });
});

describe('block', () => {
  it('blocked users vanish everywhere, both ways', async () => {
    const me = await viewer();
    const her = await make();
    await post(her, `/interests/${me.id}`).expect(200);
    const match = await post(me, `/interests/${her.id}`).expect(200);
    expect(match.body.matched).toBe(true);
    expect(await ids(me)).toContain(her.id);

    await post(me, `/blocks/${her.id}`).expect(204);
    expect(await ids(me)).not.toContain(her.id);
    expect(await ids(her, '&objective=long_term')).toEqual([]); // she is a woman into men; I'm gone for her
    await get(me, `/users/${her.id}`).expect(404);
    await get(her, `/users/${me.id}`).expect(404);
    await post(her, `/interests/${me.id}`).expect(404);
    expect((await get(me, '/notifications').expect(200)).body.items).toHaveLength(0);
    expect((await get(me, '/notifications/unread-count').expect(200)).body.count).toBe(0);
    expect((await get(me, '/matches').expect(200)).body.items).toHaveLength(0);
    const [m] = await db.select().from(matches).where(and(eq(matches.id, match.body.matchId)));
    expect(m.unmatchedAt).not.toBeNull();
    expect((await get(me, '/blocks').expect(200)).body.items.map((b: { id: string }) => b.id)).toEqual([her.id]);

    await del(me, `/blocks/${her.id}`).expect(204);
    expect(await ids(me)).toContain(her.id);
  });
});
