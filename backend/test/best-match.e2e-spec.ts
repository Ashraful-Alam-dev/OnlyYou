/**
 * @jest-environment ./onnx-environment.cjs
 */
// C3 part C verification list (docs/plan.md): the football pair finds each other with the real
// model, hard filters hold even with identical vectors, location breaks ties, a bio edit embeds
// once (and no edit, no embed), the cache serves the second search, 5 fresh searches an hour.
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job, Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { signAccessToken } from '../src/auth/tokens';
import { dhakaToday } from '../src/common/dhaka-time';
import { blocks, photos, profileEmbeddings, profiles, uploads, users } from '../src/db/schema';
import { Embedder } from '../src/matching/embedder';
import { EmbeddingsProcessor } from '../src/matching/embeddings.processor';
import { EmbeddingsReconciler } from '../src/matching/embeddings-reconciler.service';
import type { EmbedJob } from '../src/queues/queues';
import { RedisService } from '../src/redis/redis.service';
import { bootApp, resetDb, resetRedis, testDb } from './helpers';

const { db, pool } = testDb();
let app: INestApplication;
let queue: Queue<EmbedJob>;
const api = () => request(app.getHttpServer());

type U = { id: string; cookie: string };
type Opts = Partial<typeof profiles.$inferInsert>;

function dobForAge(years: number): string {
  const [y, m, d] = dhakaToday().split('-').map(Number);
  return new Date(Date.UTC(y - years, m - 1, d - 3)).toISOString().slice(0, 10);
}

let n = 0;
/** A listable user with a profile photo: a 22-year-old DU woman into men, long term, Dhaka. */
async function make(o: Opts = {}): Promise<U> {
  const [{ id }] = await db
    .insert(users)
    .values({ email: `b${++n}@du.ac.bd`, passwordHash: 'x', emailVerifiedAt: new Date() })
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
    department: 'CSE',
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
  const token = await signAccessToken(process.env.JWT_ACCESS_SECRET!, { sub: id, role: 'user', sid: randomUUID() }, 900);
  return { id, cookie: `oy_at=${token}` };
}
const man = (o: Opts = {}) => make({ gender: 'man', interestedIn: ['woman'], ...o });

/** The same unit vector for everyone: only the SQL terms can tell people apart. */
const SAME = Array.from({ length: 384 }, () => 1 / Math.sqrt(384));
async function sameVectors(...us: U[]) {
  await db
    .insert(profileEmbeddings)
    .values(us.map((u) => ({ userId: u.id, selfVec: SAME, seekVec: SAME, model: 'test', sourceHash: 'x' })));
}

const best = (u: U, body: object = {}) => api().post('/api/match/best').set('Cookie', u.cookie).send(body);
const bestIds = async (u: U) => ((await best(u, { refresh: true }).expect(200)).body.items as { id: string }[]).map((c) => c.id);

/** A worker processor run in-process, with the embedder given. */
function processor(embedder: Embedder) {
  return new EmbeddingsProcessor(db as never, embedder, app.get(RedisService));
}
const run = (p: EmbeddingsProcessor, userId: string) => p.process({ data: { userId } } as Job<EmbedJob>);

/** Stands in for the model: counts calls and returns a fixed vector. */
class CountingEmbedder {
  model = 'counting';
  calls = 0;
  async embed(texts: string[]) {
    this.calls++;
    return texts.map(() => SAME);
  }
}

beforeAll(async () => {
  app = await bootApp();
  queue = app.get(getQueueToken('embeddings'));
});
beforeEach(async () => {
  await resetDb(db);
  await resetRedis();
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('best match with the real model', () => {
  it('the football pair rank each other in the top 3', async () => {
    const football = { hobbies: ['football', 'tea'] };
    const he = await man({
      ...football,
      bio: 'Captain of the department football team. I watch every Premier League match.',
      partnerPreferences: 'Loves football, can talk about Messi and Ronaldo for hours, and comes to my matches.',
    });
    const she = await make({
      ...football,
      bio: 'Striker in the women\'s football league. Football is my whole weekend.',
      partnerPreferences: 'Plays or watches football, follows the Premier League and the World Cup.',
    });
    const women = await Promise.all(
      [
        ['poetry', 'Writes Bangla poetry and reads Jibanananda all night.', 'Loves literature and quiet evenings.'],
        ['cooking', 'Bakes cakes and tries a new biryani recipe every week.', 'Enjoys food and cooking together.'],
        ['painting', 'Paints watercolours of old Dhaka streets.', 'Likes art galleries and museums.'],
        ['chess', 'Plays online chess and solves puzzles.', 'Enjoys board games and strategy.'],
        ['classical music', 'Sings Rabindra Sangeet and plays the harmonium.', 'Loves music and concerts.'],
      ].map(([h, bio, pref]) => make({ hobbies: [h], bio, partnerPreferences: pref })),
    );
    const men = await Promise.all(
      [
        ['gardening', 'Grows tomatoes on the rooftop.', 'Likes plants and slow mornings.'],
        ['photography', 'Shoots street photography with an old film camera.', 'Enjoys art and photo walks.'],
        ['coding', 'Builds compilers for fun.', 'Likes programming and hackathons.'],
        ['reading', 'Reads history books about the Mughals.', 'Enjoys libraries and long talks.'],
      ].map(([h, bio, pref]) => man({ hobbies: [h], bio, partnerPreferences: pref })),
    );

    const p = processor(new Embedder(app.get(ConfigService)));
    for (const u of [he, she, ...women, ...men]) expect(await run(p, u.id)).toBe('embedded');

    const his = await best(he).expect(200);
    expect(his.body.mode).toBe('semantic');
    expect(his.body.items.slice(0, 3).map((c: { id: string }) => c.id)).toContain(she.id);
    const top = his.body.items[0];
    expect(top).toMatchObject({ id: she.id });
    expect(top.compat).toBeGreaterThan(his.body.items[his.body.items.length - 1].compat);
    expect(top.reasons).toEqual(expect.arrayContaining(['Both into football & tea']));
    expect(typeof top.verdict).toBe('string');

    const hers = (await bestIds(she)).slice(0, 3);
    expect(hers).toContain(he.id);
  }, 120_000);
});

describe('hard filters and location', () => {
  it('hold even when every vector is identical (incl. location `must` and blocks)', async () => {
    const me = await man({ locationScope: 'same_division', locationPriority: 'must' });
    const ok = await make();
    const blind = await make({ objectives: ['blind_date'] }); // blind date fits any objective
    const hidden = await Promise.all([
      make({ objectives: ['casual'] }), // not compatible with long term
      make({ interestedIn: ['woman'] }),
      make({ dob: dobForAge(28) }),
      make({ division: 'sylhet', district: 'Sylhet' }), // outside my `must`
      make({ division: 'dhaka', district: 'Gazipur', locationScope: 'same_district', locationPriority: 'must' }), // her `must` excludes me
      make({ pausedAt: new Date() }),
      make({ completion: 40 }),
      make(), // blocked below
    ]);
    await db.insert(blocks).values({ blockerId: hidden[7].id, blockedId: me.id });
    await sameVectors(me, ok, blind, ...hidden);

    expect(new Set(await bestIds(me))).toEqual(new Set([ok.id, blind.id]));
  });

  it('with equal vectors: same district > same division > another division', async () => {
    const me = await man({ universitySlug: 'buet', department: 'EEE' });
    const otherDivision = await make({ division: 'sylhet', district: 'Sylhet', universitySlug: 'sust' });
    const sameDivision = await make({ district: 'Gazipur' });
    const sameDistrict = await make();
    await sameVectors(me, otherDivision, sameDivision, sameDistrict);

    const res = await best(me).expect(200);
    expect(res.body.items.map((c: { id: string }) => c.id)).toEqual([sameDistrict.id, sameDivision.id, otherDivision.id]);
    expect(res.body.items[0].reasons).toContain('Both in Dhaka');
    expect(res.body.items[1].reasons).toContain('Same division');
  });

  it('without my embedding it falls back to the SQL score', async () => {
    const me = await man();
    const her = await make();
    const res = await best(me).expect(200);
    expect(res.body.mode).toBe('basic');
    expect(res.body.items.map((c: { id: string }) => c.id)).toEqual([her.id]);
  });

  it('an incomplete profile may not search', async () => {
    const me = await man({ completion: 30 });
    const res = await best(me).expect(422);
    expect(res.body.code).toBe('profile_incomplete');
  });
});

describe('embedding jobs', () => {
  it('a bio edit queues one debounced job and embeds once; no edit, no embed', async () => {
    const me = await man({ bio: 'Old bio' });
    const patch = (body: object) => api().patch('/api/me/profile').set('Cookie', me.cookie).send(body).expect(200);

    await patch({ bio: 'New bio, take one' });
    await patch({ bio: 'New bio, take two' });
    const waiting = (await queue.getDelayed()).filter((j) => j.data.userId === me.id);
    expect(waiting).toHaveLength(1);

    const fake = new CountingEmbedder();
    const p = processor(fake as unknown as Embedder);
    expect(await run(p, me.id)).toBe('embedded');
    expect(fake.calls).toBe(1);
    expect(await run(p, me.id)).toBe('unchanged');
    expect(fake.calls).toBe(1);

    // A setting or a non-text field queues nothing new.
    await waiting[0].remove();
    await api().patch('/api/me/settings').set('Cookie', me.cookie).send({ paused: false }).expect(200);
    await patch({ ageMax: 26 });
    expect((await queue.getDelayed()).filter((j) => j.data.userId === me.id)).toHaveLength(0);

    // The next real edit embeds again, and drops my cached result.
    await patch({ bio: 'Third bio' });
    expect(await run(p, me.id)).toBe('embedded');
    expect(fake.calls).toBe(2);
    const [row] = await db.select().from(profileEmbeddings).where(eq(profileEmbeddings.userId, me.id));
    expect(row.model).toBe('counting');
  });

  it('the reconciler queues profiles with no or stale embeddings', async () => {
    const fresh = await man();
    const stale = await man();
    const missing = await man();
    await sameVectors(fresh, stale);
    const old = new Date(Date.now() - 10 * 60_000);
    await db.update(profiles).set({ updatedAt: old });
    await db.update(profileEmbeddings).set({ updatedAt: new Date(old.getTime() - 60_000) }).where(eq(profileEmbeddings.userId, stale.id));
    await db.update(profileEmbeddings).set({ model: 'counting' }).where(eq(profileEmbeddings.userId, fresh.id));

    const reconciler = new EmbeddingsReconciler(db as never, queue, { model: 'counting' } as Embedder);
    expect(await reconciler.run()).toBe(2);
    const queued = (await queue.getWaiting()).map((j) => j.data.userId);
    expect(new Set(queued)).toEqual(new Set([stale.id, missing.id]));
  });
});

describe('cache and rate limit', () => {
  it('the second search within 30 min comes from the cache; 5 fresh searches an hour', async () => {
    const me = await man();
    const her = await make();
    await sameVectors(me, her);

    const first = await best(me).expect(200);
    expect(first.body.cached).toBe(false);
    const second = await best(me).expect(200);
    expect(second.body.cached).toBe(true);
    expect(second.body.computedAt).toBe(first.body.computedAt);

    // Blocking drops the cache, so she is gone at once.
    await api().post(`/api/blocks/${her.id}`).set('Cookie', me.cookie).expect(204);
    const after = await best(me).expect(200);
    expect(after.body.cached).toBe(false);
    expect(after.body.items).toHaveLength(0);

    for (let i = 0; i < 3; i++) await best(me, { refresh: true }).expect(200); // fresh #3..#5
    const limited = await best(me, { refresh: true }).expect(429);
    expect(limited.headers['retry-after']).toBeDefined();
  });
});
