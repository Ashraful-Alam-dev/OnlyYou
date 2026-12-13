// C2 verification list (docs/plan.md): sign-up rules, OTP, cookies, refresh rotation and reuse,
// parallel refresh, rate limits, CSRF, logout everywhere, password reset.
import { INestApplication } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import request from 'supertest';
import { ageOn, dhakaToday } from '../src/common/dhaka-time';
import { sha256 as sha } from '../src/auth/tokens';
import { auditLogs, emailOtps, refreshTokens, users } from '../src/db/schema';
import { cookiesOf, FakeMail, bootApp, nextIp, resetDb, resetRedis, setCookieLine, testDb } from './helpers';

const { db, pool } = testDb();
const mail = new FakeMail();
let app: INestApplication;
const api = () => request(app.getHttpServer());

const PASSWORD = 'tong-cha-2026';
/** A YYYY-MM-DD birth date that makes someone exactly `years` old today in Dhaka. */
function dobForAge(years: number, dayOffset = 0): string {
  const [y, m, d] = dhakaToday().split('-').map(Number);
  const date = new Date(Date.UTC(y - years, m - 1, d + dayOffset));
  return date.toISOString().slice(0, 10);
}

const signup = (email: string, extra: Record<string, unknown> = {}) =>
  api()
    .post('/api/auth/signup')
    .set('X-Forwarded-For', nextIp())
    .send({ name: 'Rafi Ahmed', email, dob: dobForAge(21), password: PASSWORD, ...extra });

/** Signs up + verifies; returns the cookies of the first session. */
async function verifiedUser(email: string): Promise<Record<string, string>> {
  await signup(email).expect(201);
  const res = await api()
    .post('/api/auth/verify-email')
    .set('X-Forwarded-For', nextIp())
    .send({ email, code: mail.lastCode(email) })
    .expect(200);
  return cookiesOf(res);
}

const cookie = (jar: Record<string, string>, ...names: string[]) =>
  names.map((n) => `${n}=${jar[n]}`).join('; ');

beforeAll(async () => {
  await resetDb(db);
  await resetRedis();
  app = await bootApp(mail);
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('sign-up rules', () => {
  it.each(['x@gmail.com', 'x@ac.bd', 'x@du.ac.bd.evil.com'])('%s is refused (422)', async (email) => {
    const res = await signup(email).expect(422);
    expect(res.body.code).toBe('university_unknown');
    expect(res.body.requestable).toBe(email !== 'x@gmail.com');
  });

  it.each([
    ['nabila@du.ac.bd', 'University of Dhaka'],
    ['tanvir@g.bracu.ac.bd', 'BRAC University'],
  ])('%s is accepted with the right university', async (email, name) => {
    const res = await signup(email).expect(201);
    expect(res.body.university).toBe(name);
    expect(mail.lastCode(email)).toMatch(/^\d{6}$/);
  });

  it('age 17 is refused, 18 today is accepted', async () => {
    const seventeen = dobForAge(18, 1); // 18th birthday is tomorrow
    expect(ageOn(seventeen, dhakaToday())).toBe(17);
    expect((await signup('young@du.ac.bd', { dob: seventeen }).expect(422)).body.code).toBe('underage');
    await signup('just18@du.ac.bd', { dob: dobForAge(18) }).expect(201);
  });

  it('bad phone and short password give field errors', async () => {
    const res = await signup('fields@du.ac.bd', { phone: '0123', password: 'short' }).expect(400);
    expect(res.body.fields.join(' ')).toMatch(/phone/);
    expect(res.body.fields.join(' ')).toMatch(/password/);
  });

  it('a verified email cannot sign up again', async () => {
    await verifiedUser('taken@du.ac.bd');
    expect((await signup('TAKEN@du.ac.bd').expect(409)).body.code).toBe('email_taken');
  });
});

describe('email OTP', () => {
  it('only the hash is stored', async () => {
    await signup('hash@du.ac.bd').expect(201);
    const code = mail.lastCode('hash@du.ac.bd');
    const rows = await db.select().from(emailOtps).where(eq(emailOtps.email, 'hash@du.ac.bd'));
    expect(rows).toHaveLength(1);
    expect(rows[0].codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].codeHash).not.toContain(code);
  });

  it('5 wrong tries kill the code, even for the right code afterwards', async () => {
    const email = 'brute@du.ac.bd';
    await signup(email).expect(201);
    const right = mail.lastCode(email);
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 4; i >= 0; i--) {
      const res = await api().post('/api/auth/verify-email').send({ email, code: wrong }).expect(400);
      expect(res.body.attemptsLeft).toBe(i);
    }
    const res = await api().post('/api/auth/verify-email').send({ email, code: right }).expect(400);
    expect(res.body.code).toBe('otp_dead');
  });

  it('an expired code is refused', async () => {
    const email = 'late@du.ac.bd';
    await signup(email).expect(201);
    await db.update(emailOtps).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(emailOtps.email, email));
    const res = await api().post('/api/auth/verify-email').send({ email, code: mail.lastCode(email) }).expect(400);
    expect(res.body.code).toBe('otp_expired');
  });

  it('resend gives a new code and the old one stops working; 2nd resend within a minute → 429', async () => {
    const email = 'resend@du.ac.bd';
    await signup(email).expect(201);
    const first = mail.lastCode(email);
    await api().post('/api/auth/resend-otp').send({ email }).expect(200);
    const second = mail.lastCode(email);
    await api().post('/api/auth/resend-otp').send({ email }).expect(429);
    if (first !== second) {
      await api().post('/api/auth/verify-email').send({ email, code: first }).expect(400);
    }
    await api().post('/api/auth/verify-email').send({ email, code: second }).expect(200);
  });
});

describe('sessions and cookies', () => {
  it('cookie flags: HttpOnly, Secure, SameSite=Lax; refresh cookie only on /api/auth', async () => {
    const email = 'cookies@du.ac.bd';
    await signup(email).expect(201);
    const res = await api().post('/api/auth/verify-email').send({ email, code: mail.lastCode(email) }).expect(200);
    const at = setCookieLine(res, 'oy_at')!;
    const rt = setCookieLine(res, 'oy_rt')!;
    for (const line of [at, rt]) {
      expect(line).toMatch(/HttpOnly/);
      expect(line).toMatch(/Secure/);
      expect(line).toMatch(/SameSite=Lax/);
      expect(line).not.toMatch(/Domain=/);
    }
    expect(at).toMatch(/Path=\/(;|$)/);
    expect(rt).toMatch(/Path=\/api\/auth(;|$)/);
    expect(res.body.university.slug).toBe('du');
  });

  it('/auth/me needs a session', async () => {
    await api().get('/api/auth/me').expect(401);
    const jar = await verifiedUser('me@du.ac.bd');
    const res = await api().get('/api/auth/me').set('Cookie', cookie(jar, 'oy_at')).expect(200);
    expect(res.body.email).toBe('me@du.ac.bd');
  });

  it('refresh rotates; a reused old token revokes the whole family', async () => {
    const jar = await verifiedUser('rotate@du.ac.bd');
    const r1 = await api().post('/api/auth/refresh').set('Cookie', cookie(jar, 'oy_rt')).expect(200);
    const jar2 = cookiesOf(r1);
    expect(jar2.oy_rt).toBeDefined();
    expect(jar2.oy_rt).not.toBe(jar.oy_rt);

    // Move the first rotation out of the two-tab race window, then replay the stolen old token.
    const [user] = await db.select().from(users).where(eq(users.email, 'rotate@du.ac.bd'));
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date(Date.now() - 60_000) })
      .where(and(eq(refreshTokens.userId, user.id), eq(refreshTokens.tokenHash, sha(jar.oy_rt))));

    const reuse = await api().post('/api/auth/refresh').set('Cookie', cookie(jar, 'oy_rt')).expect(401);
    expect(reuse.body.code).toBe('refresh_reuse');
    const live = await db
      .select()
      .from(refreshTokens)
      .where(and(eq(refreshTokens.userId, user.id), isNull(refreshTokens.revokedAt)));
    expect(live).toHaveLength(0);
    // The newer token and its access token are dead too.
    await api().post('/api/auth/refresh').set('Cookie', cookie(jar2, 'oy_rt')).expect(401);
    await api().get('/api/auth/me').set('Cookie', cookie(jar2, 'oy_at')).expect(401);
    const audit = await db.select().from(auditLogs).where(eq(auditLogs.action, 'auth.refresh_reuse'));
    expect(audit.some((a) => a.actorId === user.id)).toBe(true);
  });

  it('refresh with no cookie: a clean 401 that clears the cookies', async () => {
    const res = await api().post('/api/auth/refresh').expect(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'unauthenticated' });
    expect(String(res.headers['set-cookie'])).toContain('oy_at=;');
  });

  it('two parallel refreshes with the same token: exactly one succeeds, the session survives', async () => {
    const jar = await verifiedUser('tabs@du.ac.bd');
    const results = await Promise.all(
      [1, 2].map(() => api().post('/api/auth/refresh').set('Cookie', cookie(jar, 'oy_rt'))),
    );
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([200, 409]);
    const winner = cookiesOf(results.find((r) => r.status === 200)!);
    await api().post('/api/auth/refresh').set('Cookie', cookie(winner, 'oy_rt')).expect(200);
  });

  it('logout ends this session only; logout-all ends every session at once', async () => {
    await verifiedUser('multi@du.ac.bd');
    const login = () =>
      api().post('/api/auth/login').set('X-Forwarded-For', nextIp()).send({ email: 'multi@du.ac.bd', password: PASSWORD }).expect(200);
    const phone = cookiesOf(await login());
    const laptop = cookiesOf(await login());
    const tablet = cookiesOf(await login());

    await api().post('/api/auth/logout').set('Cookie', cookie(phone, 'oy_rt')).expect(200);
    await api().get('/api/auth/me').set('Cookie', cookie(phone, 'oy_at')).expect(401);
    await api().get('/api/auth/me').set('Cookie', cookie(laptop, 'oy_at')).expect(200);

    const res = await api().post('/api/auth/logout-all').set('Cookie', cookie(laptop, 'oy_at')).expect(200);
    expect(res.body.sessionsEnded).toBeGreaterThanOrEqual(2);
    await api().get('/api/auth/me').set('Cookie', cookie(tablet, 'oy_at')).expect(401);
    await api().post('/api/auth/refresh').set('Cookie', cookie(tablet, 'oy_rt')).expect(401);
  });
});

describe('login', () => {
  it('wrong password → 401 + audit; unverified → 403', async () => {
    await verifiedUser('login@du.ac.bd');
    const res = await api().post('/api/auth/login').set('X-Forwarded-For', nextIp()).send({ email: 'login@du.ac.bd', password: 'nope-nope' }).expect(401);
    expect(res.body.message).toBe('Wrong email or password.');
    const fails = await db.select().from(auditLogs).where(eq(auditLogs.action, 'auth.login_failed'));
    expect(fails.length).toBeGreaterThan(0);

    await signup('pending@du.ac.bd').expect(201);
    const res2 = await api().post('/api/auth/login').set('X-Forwarded-For', nextIp()).send({ email: 'pending@du.ac.bd', password: PASSWORD }).expect(403);
    expect(res2.body.code).toBe('email_unverified');
  });

  it('suspended → 403 with the reason', async () => {
    await verifiedUser('bad@du.ac.bd');
    await db.update(users).set({ status: 'suspended', suspendReason: 'spam' }).where(eq(users.email, 'bad@du.ac.bd'));
    const res = await api().post('/api/auth/login').set('X-Forwarded-For', nextIp()).send({ email: 'bad@du.ac.bd', password: PASSWORD }).expect(403);
    expect(res.body.message).toMatch(/spam/);
  });

  it('6th login in 15 min from one IP for one email → 429 with Retry-After', async () => {
    const ip = nextIp();
    for (let i = 0; i < 5; i++) {
      await api().post('/api/auth/login').set('X-Forwarded-For', ip).send({ email: 'ratelimit@du.ac.bd', password: 'whatever1' }).expect(401);
    }
    const res = await api().post('/api/auth/login').set('X-Forwarded-For', ip).send({ email: 'ratelimit@du.ac.bd', password: 'whatever1' }).expect(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('CSRF', () => {
  it('a POST with a foreign Origin → 403; our own Origin passes', async () => {
    await api().post('/api/auth/login').set('Origin', 'https://evil.example').send({ email: 'a@du.ac.bd', password: 'x' }).expect(403);
    await api()
      .post('/api/auth/login')
      .set('Origin', process.env.WEB_ORIGIN!)
      .set('X-Forwarded-For', nextIp())
      .send({ email: 'nobody@du.ac.bd', password: 'whatever1' })
      .expect(401);
  });

  it('a form-encoded POST → 415', async () => {
    await api().post('/api/auth/login').type('form').send({ email: 'a@du.ac.bd', password: 'x' }).expect(415);
  });
});

describe('password reset', () => {
  it('forgot answers the same for unknown emails', async () => {
    const a = await api().post('/api/auth/forgot').set('X-Forwarded-For', nextIp()).send({ email: 'ghost@du.ac.bd' }).expect(200);
    await verifiedUser('forgetful@du.ac.bd');
    const b = await api().post('/api/auth/forgot').set('X-Forwarded-For', nextIp()).send({ email: 'forgetful@du.ac.bd' }).expect(200);
    expect(a.body).toEqual(b.body);
    expect(mail.sent.some((m) => m.to === 'ghost@du.ac.bd')).toBe(false);
  });

  it('reset changes the password and ends every session', async () => {
    const email = 'resetme@du.ac.bd';
    const jar = await verifiedUser(email);
    await api().post('/api/auth/forgot').set('X-Forwarded-For', nextIp()).send({ email }).expect(200);
    await api()
      .post('/api/auth/reset')
      .send({ email, code: mail.lastCode(email, 'reset'), password: 'brand-new-pass' })
      .expect(200);
    await api().get('/api/auth/me').set('Cookie', cookie(jar, 'oy_at')).expect(401);
    await api().post('/api/auth/refresh').set('Cookie', cookie(jar, 'oy_rt')).expect(401);
    await api().post('/api/auth/login').set('X-Forwarded-For', nextIp()).send({ email, password: PASSWORD }).expect(401);
    await api().post('/api/auth/login').set('X-Forwarded-For', nextIp()).send({ email, password: 'brand-new-pass' }).expect(200);
  });
});

describe('university requests', () => {
  it('an unknown university can be requested once per domain; a known one is refused', async () => {
    await api().post('/api/universities/requests').send({ email: 'a@new-uni.edu.bd', universityName: 'New University' }).expect(202);
    await api().post('/api/universities/requests').send({ email: 'b@new-uni.edu.bd', universityName: 'New University' }).expect(202);
    await api().post('/api/universities/requests').send({ email: 'c@du.ac.bd', universityName: 'Dhaka' }).expect(409);
    await api().post('/api/universities/requests').send({ email: 'd@gmail.com', universityName: 'Gmail Uni' }).expect(422);
  });
});
