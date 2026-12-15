// C2 part B verification list (docs/plan.md): profile + ring, privacy of phone/email/area,
// signed private uploads (forged signature, 20 MB, 6th photo), signed delivery URLs → 401 when
// tampered with, profile cache invalidation.
import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { dhakaToday } from '../src/common/dhaka-time';
import { interests, matches, photos, profiles, uploads, users } from '../src/db/schema';
import { profileCompletion } from '../src/profiles/completion';
import { ProfilesService } from '../src/profiles/profiles.service';
import { CloudinaryService, StoredImage } from '../src/uploads/cloudinary.service';
import { PhotoIntakeService } from '../src/uploads/photo-intake.service';
import { cookiesOf, FakeMail, bootApp, nextIp, resetDb, resetRedis, testDb } from './helpers';

const { db, pool } = testDb();
const mail = new FakeMail();
let app: INestApplication;
let cdn: CloudinaryService;
let intake: PhotoIntakeService;
const api = () => request(app.getHttpServer());
const SECRET = () => process.env.CLOUDINARY_API_SECRET!;

function dobForAge(years: number): string {
  const [y, m, d] = dhakaToday().split('-').map(Number);
  return new Date(Date.UTC(y - years, m - 1, d - 3)).toISOString().slice(0, 10);
}

type Jar = { cookie: string; id: string };
let n = 0;
/** A verified user; returns the access cookie and the user id. */
async function verifiedUser(extra: Record<string, unknown> = {}): Promise<Jar> {
  const email = `p${++n}@du.ac.bd`;
  await api()
    .post('/api/auth/signup')
    .set('X-Forwarded-For', nextIp())
    .send({ name: `Person ${n}`, email, dob: dobForAge(22), password: 'tong-cha-2026', ...extra })
    .expect(201);
  const res = await api()
    .post('/api/auth/verify-email')
    .set('X-Forwarded-For', nextIp())
    .send({ email, code: mail.lastCode(email) })
    .expect(200);
  const jar = cookiesOf(res);
  return { cookie: `oy_at=${jar.oy_at}`, id: res.body.id };
}

const get = (u: Jar, path: string) => api().get(`/api${path}`).set('Cookie', u.cookie);
const send = (u: Jar, method: 'post' | 'patch' | 'put' | 'delete', path: string, body?: object) =>
  api()[method](`/api${path}`).set('Cookie', u.cookie).send(body);

/** What Cloudinary would sign for an upload response: sha1("public_id=…&version=…" + secret). */
const cloudinarySig = (publicId: string, version: string) =>
  createHash('sha1').update(`public_id=${publicId}&version=${version}${SECRET()}`).digest('hex');

/**
 * Signs, "uploads" (Cloudinary faked) and confirms one photo. Confirm queues a `photos` job (202);
 * no worker runs in the tests, so the job's work runs here, then the status the page polls.
 */
async function fakePhoto(u: Jar, stored: Partial<StoredImage> = {}) {
  const signed = await send(u, 'post', '/uploads/sign', { kind: 'photo' }).expect(201);
  const version = '1765400000';
  const queued = await send(u, 'post', '/uploads/confirm', {
    publicId: signed.body.publicId,
    version,
    signature: cloudinarySig(signed.body.publicId, version),
  }).expect(202);
  expect(queued.body).toEqual({ status: 'processing', uploadId: signed.body.uploadId });
  expect((await get(u, `/uploads/${signed.body.uploadId}/status`).expect(200)).body.status).toBe('processing');
  jest.spyOn(cdn, 'resource').mockResolvedValueOnce({ bytes: 120_000, format: 'jpg', type: 'authenticated', ...stored });
  await intake.process(signed.body.uploadId);
  return get(u, `/uploads/${signed.body.uploadId}/status`).expect(200);
}

beforeAll(async () => {
  await resetDb(db);
  await resetRedis();
  app = await bootApp(mail);
  cdn = app.get(CloudinaryService);
  intake = app.get(PhotoIntakeService);
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('my profile', () => {
  /** For the rejected requests: they change nothing, so one user serves them all. */
  let shared: Jar;
  beforeAll(async () => {
    shared = await verifiedUser();
  });

  it('needs a session', async () => {
    await api().get('/api/me/profile').expect(401);
  });

  it('GET shows every field, the settings defaults and the ring', async () => {
    const u = await verifiedUser({ phone: '01712345678' });
    const res = await get(u, '/me/profile').expect(200);
    expect(res.body.university.name).toBe('University of Dhaka');
    expect(res.body.settings).toEqual({
      phoneVisibility: 'only_me',
      emailVisibility: 'only_me',
      socialVisibility: 'matches',
      areaVisibility: 'only_me',
      paused: false,
      hideCampus: 'off',
    });
    expect(res.body.locationScope).toBe('same_division');
    expect(res.body.completion.groups.map((g: { key: string }) => g.key)).toEqual(['photos', 'about', 'wants', 'identity', 'contact']);
  });

  it('PATCH saves fields and the stored ring total matches profileCompletion()', async () => {
    const u = await verifiedUser();
    const res = await send(u, 'patch', '/me/profile', {
      gender: 'woman',
      department: 'CSE',
      session: '2021-22',
      division: 'sylhet',
      district: 'Sylhet',
      area: '  Zindabazar ',
      bio: 'Canteen regular. I will judge you by your cha order.',
      hobbies: ['Football', 'football ', 'chess', 'tong cha'],
      objectives: ['long_term'],
      interestedIn: ['man'],
      ageMin: 20,
      ageMax: 27,
      locationScope: 'same_district',
      locationPriority: 'must',
    }).expect(200);
    expect(res.body.hobbies).toEqual(['Football', 'chess', 'tong cha']);
    expect(res.body.area).toBe('Zindabazar');

    const [row] = await db.select().from(profiles).where(eq(profiles.userId, u.id));
    const expected = profileCompletion({ ...row, emailVerified: true, photoPositions: [] });
    expect(row.completion).toBe(expected.total);
    expect(res.body.completion.total).toBe(expected.total);
    expect(res.body.completion.groups).toEqual(expected.groups);
  });

  it('an empty text clears a field; a new division drops the old district', async () => {
    const u = await verifiedUser();
    await send(u, 'patch', '/me/profile', { division: 'dhaka', district: 'Gazipur', bio: 'hello there' }).expect(200);
    const res = await send(u, 'patch', '/me/profile', { division: 'khulna', bio: '' }).expect(200);
    expect(res.body.bio).toBeNull();
    expect(res.body.district).toBeNull();
  });

  it.each([
    [{ district: 'Sylhet' }, 'district_needs_division'],
    [{ division: 'dhaka', district: 'Sylhet' }, 'district_not_in_division'],
    [{ ageMin: 30, ageMax: 25 }, 'age_range'],
    [{ session: '2021-25' }, 'session'],
  ])('%j → 422 %s', async (body, code) => {
    expect((await send(shared, 'patch', '/me/profile', body).expect(422)).body.code).toBe(code);
  });

  it.each([
    { phone: '0123' },
    { name: null },
    { dob: '2001-01-01' },
    { hobbies: Array.from({ length: 16 }, (_, i) => `h${i}`) },
    { interestedIn: ['robot'] },
    { ageMin: 17 },
  ])('%j → 400', async (body) => {
    await send(shared, 'patch', '/me/profile', body).expect(400);
  });

  it('settings: pause and hide campus', async () => {
    const u = await verifiedUser();
    const res = await send(u, 'patch', '/me/settings', { paused: true, hideCampus: 'my_department', phoneVisibility: 'matches' }).expect(200);
    expect(res.body.settings).toMatchObject({ paused: true, hideCampus: 'my_department', phoneVisibility: 'matches' });
    const [row] = await db.select().from(profiles).where(eq(profiles.userId, u.id));
    expect(row.pausedAt).not.toBeNull();
    expect((await send(u, 'patch', '/me/settings', { paused: false }).expect(200)).body.settings.paused).toBe(false);
  });
});

describe('privacy: GET /users/:id', () => {
  let owner: Jar;
  let stranger: Jar;
  let match: Jar;

  beforeAll(async () => {
    owner = await verifiedUser({ phone: '01812345678' });
    stranger = await verifiedUser();
    match = await verifiedUser();
    await send(owner, 'patch', '/me/profile', { division: 'dhaka', district: 'Dhaka', area: 'Mirpur 10' }).expect(200);
    const [a, b] = [owner.id, match.id].sort();
    await db.insert(matches).values({ userA: a, userB: b });
  });

  it('phone only_me: a stranger never sees it, a match always does (D-029); the dob is never sent', async () => {
    const res = await get(stranger, `/users/${owner.id}`).expect(200);
    expect(res.body.profile).not.toHaveProperty('phone');
    expect(res.body.profile).not.toHaveProperty('email');
    expect(res.body.profile).not.toHaveProperty('area');
    expect(JSON.stringify(res.body)).not.toContain('01812345678');
    const seen = await get(match, `/users/${owner.id}`).expect(200);
    expect(seen.body.profile.phone).toBe('01812345678');
    expect(seen.body.profile.email).toBeDefined();
    expect(seen.body.profile).not.toHaveProperty('area');
    for (const r of [res, seen]) {
      expect(r.body.profile).not.toHaveProperty('dob');
      expect(r.body.profile.age).toBe(22);
    }
    expect((await get(match, `/users/${owner.id}`)).body.relation).toBe('match');
  });

  it('phone matches: only the match sees it (the cache is dropped after the change)', async () => {
    await get(stranger, `/users/${owner.id}`).expect(200); // warms profile:{id}
    await send(owner, 'patch', '/me/settings', { phoneVisibility: 'matches', areaVisibility: 'matches' }).expect(200);
    expect((await get(match, `/users/${owner.id}`)).body.profile.phone).toBe('01812345678');
    expect((await get(match, `/users/${owner.id}`)).body.profile.area).toBe('Mirpur 10');
    expect((await get(stranger, `/users/${owner.id}`)).body.profile).not.toHaveProperty('phone');
  });

  it('everyone: strangers see it too', async () => {
    await send(owner, 'patch', '/me/settings', { phoneVisibility: 'everyone', emailVisibility: 'everyone' }).expect(200);
    const res = await get(stranger, `/users/${owner.id}`).expect(200);
    expect(res.body.profile.phone).toBe('01812345678');
    expect(res.body.profile.email).toMatch(/@du\.ac\.bd$/);
    await send(owner, 'patch', '/me/settings', { phoneVisibility: 'only_me', emailVisibility: 'only_me' }).expect(200);
  });

  it('paused: strangers get 404, the match still sees the profile', async () => {
    await send(owner, 'patch', '/me/settings', { paused: true }).expect(200);
    await get(stranger, `/users/${owner.id}`).expect(404);
    await get(match, `/users/${owner.id}`).expect(200);
    await send(owner, 'patch', '/me/settings', { paused: false }).expect(200);
  });

  it('someone who shot at me: I can open their profile without shooting back, even in ghost mode', async () => {
    const admirer = await verifiedUser({ phone: '01912345678' });
    await send(admirer, 'patch', '/me/settings', { paused: true, phoneVisibility: 'matches' }).expect(200);
    await get(stranger, `/users/${admirer.id}`).expect(404); // paused: hidden from strangers
    await db.insert(interests).values({ fromId: admirer.id, toId: owner.id });
    const res = await get(owner, `/users/${admirer.id}`).expect(200);
    expect(res.body.relation).toBe('admirer');
    expect(res.body.profile).not.toHaveProperty('phone'); // matches-only until it's mutual
    // A shot only opens the profile one way: the sender gains nothing.
    expect((await get(admirer, `/users/${owner.id}`).expect(200)).body.relation).toBe('stranger');
  });

  it('unknown, unverified or suspended users are 404', async () => {
    await get(stranger, '/users/00000000-0000-4000-8000-000000000000').expect(404);
    await get(stranger, '/users/not-a-uuid').expect(400);
    await db.update(users).set({ status: 'suspended', suspendReason: 'test' }).where(eq(users.id, match.id));
    // The suspension path (C4) drops profile:{id}; here we drop it by hand.
    await app.get(ProfilesService).invalidate(match.id);
    await get(stranger, `/users/${match.id}`).expect(404);
    await db.update(users).set({ status: 'active', suspendReason: null }).where(eq(users.id, match.id));
  });
});

describe('photos: signed private uploads', () => {
  it('sign returns signed form fields for a private upload into the onlyyou folder', async () => {
    const u = await verifiedUser();
    const res = await send(u, 'post', '/uploads/sign', { kind: 'photo' }).expect(201);
    expect(res.body.publicId).toMatch(/^onlyyou\/photos\/[0-9a-f-]{36}$/);
    expect(res.body.fields).toMatchObject({ type: 'authenticated', allowed_formats: 'jpg,png,webp', public_id: res.body.publicId });
    expect(res.body.fields.signature).toMatch(/^[0-9a-f]{40}$/);
    expect(res.body.fields).not.toHaveProperty('api_secret');
    await send(u, 'post', '/uploads/sign', { kind: 'video' }).expect(400); // only photo or pdf
  });

  it('a forged signature is rejected and nothing is stored', async () => {
    const u = await verifiedUser();
    const signed = await send(u, 'post', '/uploads/sign', { kind: 'photo' }).expect(201);
    const spy = jest.spyOn(cdn, 'resource');
    const res = await send(u, 'post', '/uploads/confirm', {
      publicId: signed.body.publicId,
      version: '1765400000',
      signature: 'a'.repeat(40),
    }).expect(400);
    expect(res.body.code).toBe('bad_signature');
    expect(spy).not.toHaveBeenCalled();
    expect(await db.$count(photos, eq(photos.userId, u.id))).toBe(0);
  });

  it("someone else's upload can't be confirmed", async () => {
    const [a, b] = [await verifiedUser(), await verifiedUser()];
    const signed = await send(a, 'post', '/uploads/sign', { kind: 'photo' }).expect(201);
    await send(b, 'post', '/uploads/confirm', {
      publicId: signed.body.publicId,
      version: '1',
      signature: cloudinarySig(signed.body.publicId, '1'),
    }).expect(404);
  });

  it('a 20 MB file is rejected and deleted from Cloudinary', async () => {
    const u = await verifiedUser();
    const destroy = jest.spyOn(cdn, 'destroy').mockResolvedValue(true);
    const res = await fakePhoto(u, { bytes: 20 * 1024 * 1024 });
    expect(res.body).toMatchObject({ status: 'failed', code: 'too_big' });
    expect(destroy).toHaveBeenCalledTimes(1);
    const [row] = await db.select().from(uploads).where(eq(uploads.userId, u.id));
    expect(row.status).toBe('deleted');
  });

  it('a gif is rejected', async () => {
    const u = await verifiedUser();
    jest.spyOn(cdn, 'destroy').mockResolvedValue(true);
    expect((await fakePhoto(u, { format: 'gif' })).body).toMatchObject({ status: 'failed', code: 'bad_format' });
  });

  it('5 photos fill positions 0..4 and the ring; a 6th is refused at sign and at confirm', async () => {
    const u = await verifiedUser();
    jest.spyOn(cdn, 'destroy').mockResolvedValue(true);
    // Sign a 6th upload early, while there is still room, to check confirm counts again.
    const early = await send(u, 'post', '/uploads/sign', { kind: 'photo' }).expect(201);
    for (let i = 0; i < 5; i++) {
      const res = await fakePhoto(u);
      expect(res.body.status).toBe('ready');
      expect(res.body.photo.position).toBe(i);
      expect(res.body.photo.thumb).toMatch(/\/image\/authenticated\/s--[\w-]{8}--\//);
    }
    const me = await get(u, '/me/profile').expect(200);
    expect(me.body.completion.groups.find((g: { key: string }) => g.key === 'photos').score).toBe(25);

    expect((await send(u, 'post', '/uploads/sign', { kind: 'photo' }).expect(409)).body.code).toBe('photo_limit');
    const late = await send(u, 'post', '/uploads/confirm', {
      publicId: early.body.publicId,
      version: '7',
      signature: cloudinarySig(early.body.publicId, '7'),
    }).expect(409);
    expect(late.body.code).toBe('photo_limit');
    expect(await db.$count(photos, eq(photos.userId, u.id))).toBe(5);
  }, 120_000); // 5 × (sign, confirm, status, job, status) against the remote test database

  it('several photos picked at once: each confirm queues a job; parallel jobs fill different slots; confirm again is safe', async () => {
    const u = await verifiedUser();
    const version = '1765400001';
    const signed = await Promise.all([0, 1, 2].map(() => send(u, 'post', '/uploads/sign', { kind: 'photo' }).expect(201)));
    for (const s of signed) {
      const body = { publicId: s.body.publicId, version, signature: cloudinarySig(s.body.publicId, version) };
      await send(u, 'post', '/uploads/confirm', body).expect(202);
      await send(u, 'post', '/uploads/confirm', body).expect(202); // a retried confirm: still one job
    }
    jest.spyOn(cdn, 'resource').mockResolvedValue({ bytes: 90_000, format: 'webp', type: 'authenticated' });
    expect(await Promise.all(signed.map((s) => intake.process(s.body.uploadId)))).toEqual(['ready', 'ready', 'ready']);
    const positions = await db.select({ p: photos.position }).from(photos).where(eq(photos.userId, u.id));
    expect(positions.map((r) => r.p).sort()).toEqual([0, 1, 2]);
    // Done: a repeat job does nothing; confirm again answers 200 with the photo.
    expect(await intake.process(signed[0].body.uploadId)).toBe('ready');
    const again = await send(u, 'post', '/uploads/confirm', {
      publicId: signed[0].body.publicId,
      version,
      signature: cloudinarySig(signed[0].body.publicId, version),
    }).expect(200);
    expect(again.body).toMatchObject({ status: 'ready', photo: { position: expect.any(Number) } });
    expect(again.body.photos).toHaveLength(3);
    // Someone else can't read my upload's status.
    await get(await verifiedUser(), `/uploads/${signed[0].body.uploadId}/status`).expect(404);
  });

  it('reorder and delete keep positions 0..n-1; deleting the profile photo promotes the next', async () => {
    const u = await verifiedUser();
    const destroy = jest.spyOn(cdn, 'destroy').mockResolvedValue(true);
    for (let i = 0; i < 3; i++) await fakePhoto(u);
    const before = (await get(u, '/me/profile')).body.photos as { id: string }[];
    const ids = before.map((p) => p.id).reverse();
    const reordered = await send(u, 'put', '/me/photos/order', { ids }).expect(200);
    expect(reordered.body.photos.map((p: { id: string }) => p.id)).toEqual(ids);
    await send(u, 'put', '/me/photos/order', { ids: ids.slice(1) }).expect(422);

    const after = await send(u, 'delete', `/me/photos/${ids[0]}`).expect(200);
    expect(after.body.photos.map((p: { id: string; position: number }) => [p.id, p.position])).toEqual([
      [ids[1], 0],
      [ids[2], 1],
    ]);
    expect(destroy).toHaveBeenCalledTimes(1);
    const other = await verifiedUser();
    await send(other, 'delete', `/me/photos/${ids[1]}`).expect(404);
  });

  it('blind-date photos reach other people only as blurred URLs', async () => {
    const owner = await verifiedUser();
    const viewer = await verifiedUser();
    await fakePhoto(owner);
    await send(owner, 'patch', '/me/profile', { objectives: ['blind_date'] }).expect(200);
    const seen = await get(viewer, `/users/${owner.id}`).expect(200);
    expect(seen.body.profile.photoMode).toBe('blurred');
    expect(seen.body.profile.photos[0].full).toContain('e_blur:2000');
    expect(seen.body.profile.photos[0].thumb).toContain('e_blur:2000');
    const mine = await get(owner, '/me/profile').expect(200);
    expect(mine.body.photos[0].full).not.toContain('e_blur');
  });
});

// The real thing: one tiny PNG goes to Cloudinary, and Cloudinary itself enforces the signatures.
describe('Cloudinary (live)', () => {
  // 1×1 transparent PNG.
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const status = async (url: string) => (await fetch(url)).status;

  it('signed URLs load; unsigned, tampered and un-blurred URLs get 401', async () => {
    const owner = await verifiedUser();
    const viewer = await verifiedUser();
    const signed = await send(owner, 'post', '/uploads/sign', { kind: 'photo' }).expect(201);

    const form = new FormData();
    for (const [k, v] of Object.entries(signed.body.fields as Record<string, string>)) form.append(k, v);
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'dot.png');
    const up = await fetch(signed.body.uploadUrl, { method: 'POST', body: form });
    const uploaded = (await up.json()) as { public_id: string; version: number; signature: string; type: string };
    expect(up.status).toBe(200);
    expect(uploaded.type).toBe('authenticated');

    // Changing a signed field (here: making it public) is refused by Cloudinary itself.
    const forged = new FormData();
    for (const [k, v] of Object.entries(signed.body.fields as Record<string, string>)) forged.append(k, k === 'type' ? 'upload' : v);
    forged.append('file', new Blob([PNG], { type: 'image/png' }), 'dot.png');
    expect((await fetch(signed.body.uploadUrl, { method: 'POST', body: forged })).status).toBe(401);

    await send(owner, 'post', '/uploads/confirm', {
      publicId: uploaded.public_id,
      version: uploaded.version,
      signature: uploaded.signature,
    }).expect(202);
    expect(await intake.process(signed.body.uploadId)).toBe('ready'); // the worker's job, against real Cloudinary
    const confirmed = await get(owner, `/uploads/${signed.body.uploadId}/status`).expect(200);
    const { thumb, full } = confirmed.body.photo as { thumb: string; full: string };

    expect(await status(thumb)).toBe(200);
    expect(await status(full)).toBe(200);
    // No signature at all.
    expect(await status(full.replace(/s--[\w-]{8}--\//, ''))).toBe(401);
    // Someone else's signature on this transformation.
    expect(await status(full.replace(/w_1080/, 'w_1200'))).toBe(401);

    // Blind date: the blurred URL works, the same URL with the blur removed does not.
    await send(owner, 'patch', '/me/profile', { objectives: ['blind_date'] }).expect(200);
    const blurred = (await get(viewer, `/users/${owner.id}`).expect(200)).body.profile.photos[0].full as string;
    expect(blurred).toContain('e_blur:2000');
    expect(await status(blurred)).toBe(200);
    expect(await status(blurred.replace('e_blur:2000/', ''))).toBe(401);

    // Clean up: deleting the photo deletes the file.
    await send(owner, 'delete', `/me/photos/${confirmed.body.photo.id}`).expect(200);
    expect(await cdn.resource(uploaded.public_id)).toBeNull();
  }, 60_000);
});
