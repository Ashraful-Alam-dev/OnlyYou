// Live chat: two people chat live; a reconnect catches up on what it missed; the same clientId
// twice stores one message; unmatched / blocked sends fail with nothing stored; two api instances
// still chat (Redis adapter); logout disconnects the socket; a lost idle DB connection is survived.
import { INestApplication } from '@nestjs/common';
import { and, count, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { Pool } from 'pg';
import { SessionsService } from '../src/auth/sessions.service';
import { DB } from '../src/db/database.module';
import { dhakaToday } from '../src/common/dhaka-time';
import { blocks, matches, messages, photos, profiles, reports, uploads, users } from '../src/db/schema';
import { bootApp, resetDb, resetRedis, testDb } from './helpers';

const { db, pool } = testDb();
let app: INestApplication;
let app2: INestApplication;
let url: string;
let url2: string;
const sockets: Socket[] = [];

type U = { id: string; cookie: string; refresh: string };

function dobForAge(years: number): string {
  const [y, m, d] = dhakaToday().split('-').map(Number);
  return new Date(Date.UTC(y - years, m - 1, d - 3)).toISOString().slice(0, 10);
}

let n = 0;
async function make(o: Partial<typeof profiles.$inferInsert> = {}): Promise<U> {
  const [{ id }] = await db
    .insert(users)
    .values({ email: `c${++n}@du.ac.bd`, passwordHash: 'x', emailVerifiedAt: new Date() })
    .returning({ id: users.id });
  await db.insert(profiles).values({ userId: id, name: `Chatter ${n}`, dob: dobForAge(22), gender: 'woman', interestedIn: ['man'], objectives: ['long_term'], completion: 80, ...o });
  const [up] = await db.insert(uploads).values({ userId: id, kind: 'photo', publicId: `onlyyou-test/${id}`, status: 'ready' }).returning({ id: uploads.id });
  await db.insert(photos).values({ userId: id, uploadId: up.id, position: 0 });
  // A real session (refresh family), so logout can be tested end to end.
  const s = await app.get(SessionsService).start({ id, role: 'user' });
  return { id, cookie: `oy_at=${s.access}`, refresh: s.refresh };
}

async function matchOf(x: U, y: U): Promise<string> {
  const [a, b] = x.id < y.id ? [x.id, y.id] : [y.id, x.id];
  const [m] = await db.insert(matches).values({ userA: a, userB: b }).returning({ id: matches.id });
  return m.id;
}

/** Ticket over HTTP, then the socket straight to the api (D-011). */
async function connect(u: U, base = url, a = app): Promise<Socket> {
  const { ticket } = (await request(a.getHttpServer()).post('/api/realtime/ticket').set('Cookie', u.cookie).expect(200)).body;
  const s = io(base, { auth: { ticket }, transports: ['websocket'], reconnection: false, forceNew: true });
  sockets.push(s);
  // The server sends `ready` once the rooms are joined.
  await new Promise<void>((resolve, reject) => {
    s.once('ready', () => resolve());
    s.once('connect_error', reject);
  });
  return s;
}

type Ack = { ok: boolean; message?: { id: number; body: string }; error?: string; code?: string; duplicate?: boolean };
const send = (s: Socket, matchId: string, body: string, clientId = randomUUID()) =>
  s.timeout(10_000).emitWithAck('message:send', { matchId, clientId, body }) as Promise<Ack>;
const next = <T>(s: Socket, event: string, ms = 10_000) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no ${event} within ${ms} ms`)), ms);
    s.once(event, (data: T) => {
      clearTimeout(t);
      resolve(data);
    });
  });
const stored = async (matchId: string) => (await db.select({ n: count() }).from(messages).where(eq(messages.matchId, matchId)))[0].n;

beforeAll(async () => {
  app = await bootApp();
  await app.listen(0);
  url = await app.getUrl();
  // A second api instance on another port, same Redis: the adapter must carry events across.
  app2 = await bootApp();
  await app2.listen(0);
  url2 = await app2.getUrl();
});
beforeEach(async () => {
  await resetDb(db);
  await resetRedis();
});
afterEach(() => {
  for (const s of sockets.splice(0)) s.disconnect();
});
afterAll(async () => {
  // Two apps, each with a Socket.IO Redis adapter and queues: closing them can take a while.
  await Promise.all([app.close(), app2.close()]);
  await pool.end();
}, 60_000);

describe('live chat', () => {
  it('two people chat live; a reconnect keeps the full history; Seen marks travel', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'] });
    const y = await make();
    const matchId = await matchOf(x, y);
    const sx = await connect(x);
    const sy = await connect(y);

    const incoming = next<{ body: string; senderId: string; id: number }>(sy, 'message:new');
    const ack = await send(sx, matchId, '  Hi! Cha after class? ☕  ');
    expect(ack).toMatchObject({ ok: true, message: { body: 'Hi! Cha after class? ☕' } });
    expect(await incoming).toMatchObject({ body: 'Hi! Cha after class? ☕', senderId: x.id });

    const typing = next<{ typing: boolean }>(sx, 'typing');
    sy.emit('typing', { matchId, typing: true });
    expect((await typing).typing).toBe(true);

    for (let i = 0; i < 3; i++) await send(sy, matchId, `reply ${i}`);
    const seen = next<{ userId: string; upToId: number }>(sy, 'message:read');
    await sx.timeout(5000).emitWithAck('message:read', { matchId, upToId: 999999 });
    expect((await seen).userId).toBe(x.id);

    // Offline for a moment: messages sent meanwhile are fetched with ?after=<last id seen>.
    const lastSeen = (await incoming).id;
    sy.disconnect();
    await send(sx, matchId, 'while you were away');
    await connect(y);
    const missed = (await request(app.getHttpServer()).get(`/api/chats/${matchId}/messages?after=${lastSeen}`).set('Cookie', y.cookie).expect(200)).body;
    expect(missed.items.map((m: { body: string }) => m.body)).toEqual(['reply 0', 'reply 1', 'reply 2', 'while you were away']);
    const hist = (await request(app.getHttpServer()).get(`/api/chats/${matchId}/messages`).set('Cookie', y.cookie).expect(200)).body;
    expect(hist.items.map((m: { body: string }) => m.body)).toEqual(['Hi! Cha after class? ☕', 'reply 0', 'reply 1', 'reply 2', 'while you were away']);

    // Paging backwards by id.
    const page = (await request(app.getHttpServer()).get(`/api/chats/${matchId}/messages?limit=2`).set('Cookie', y.cookie).expect(200)).body;
    expect(page.items.map((m: { body: string }) => m.body)).toEqual(['reply 2', 'while you were away']);
    const older = (await request(app.getHttpServer()).get(`/api/chats/${matchId}/messages?limit=2&before=${page.nextBefore}`).set('Cookie', y.cookie).expect(200)).body;
    expect(older.items.map((m: { body: string }) => m.body)).toEqual(['reply 0', 'reply 1']);

    // The list: last message, my unread count, icebreakers in the header.
    const list = (await request(app.getHttpServer()).get('/api/chats').set('Cookie', x.cookie).expect(200)).body;
    expect(list.items[0]).toMatchObject({ matchId, unread: 0, lastMessage: { body: 'while you were away' }, other: { id: y.id } });
    const yList = (await request(app.getHttpServer()).get('/api/chats').set('Cookie', y.cookie).expect(200)).body;
    expect(yList.items[0].unread).toBe(1); // 'while you were away' came after her own replies
    expect((await request(app.getHttpServer()).get('/api/chats/unread-count').set('Cookie', y.cookie).expect(200)).body).toEqual({ count: 1 });
    const info = (await request(app.getHttpServer()).get(`/api/chats/${matchId}`).set('Cookie', x.cookie).expect(200)).body;
    expect(info.icebreakers).toHaveLength(3);
  }, 60_000);

  it('the same clientId twice stores one message', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'] });
    const y = await make();
    const matchId = await matchOf(x, y);
    const sx = await connect(x);
    const clientId = randomUUID();
    const [a, b] = await Promise.all([send(sx, matchId, 'once', clientId), send(sx, matchId, 'once', clientId)]);
    expect(a.ok && b.ok).toBe(true);
    expect(a.message!.id).toBe(b.message!.id);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    expect(await stored(matchId)).toBe(1);
  });

  it('unmatched, blocked, too long or not mine → error ack, nothing stored', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'] });
    const y = await make();
    const z = await make();
    const matchId = await matchOf(x, y);
    const sx = await connect(x);
    const sz = await connect(z);

    expect(await send(sz, matchId, 'not my chat')).toMatchObject({ ok: false, code: 'chat_closed' });
    expect(await send(sx, matchId, 'x'.repeat(2001))).toMatchObject({ ok: false, code: 'too_long' });
    expect(await send(sx, matchId, '   ')).toMatchObject({ ok: false, code: 'empty' });

    await db.insert(blocks).values({ blockerId: y.id, blockedId: x.id });
    expect(await send(sx, matchId, 'blocked')).toMatchObject({ ok: false, code: 'chat_closed' });
    await db.delete(blocks);

    // Unmatch through the api: the open socket hears match:closed, and sending fails.
    const closed = next<{ matchId: string }>(sx, 'match:closed');
    await request(app.getHttpServer()).delete(`/api/matches/${matchId}`).set('Cookie', y.cookie).expect(204);
    expect((await closed).matchId).toBe(matchId);
    expect(await send(sx, matchId, 'after unmatch')).toMatchObject({ ok: false, code: 'chat_closed' });
    expect(await stored(matchId)).toBe(0);
    await request(app.getHttpServer()).get(`/api/chats/${matchId}/messages`).set('Cookie', x.cookie).expect(404);
  });

  it('10 messages in 5 s, then the 11th is rate limited', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'] });
    const y = await make();
    const matchId = await matchOf(x, y);
    const sx = await connect(x);
    // All at once: the limit is checked before any database work, so latency can't stretch the window.
    const acks = await Promise.all(Array.from({ length: 11 }, (_, i) => send(sx, matchId, `m${i}`)));
    expect(acks.filter((a) => a.ok)).toHaveLength(10);
    expect(acks.filter((a) => !a.ok)).toEqual([expect.objectContaining({ code: 'rate_limited' })]);
  }, 30_000);

  it('a blind date stays blurred in chat (D-029)', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'], objectives: ['blind_date'] });
    const y = await make({ objectives: ['blind_date'] });
    const matchId = await matchOf(x, y);
    const info = (await request(app.getHttpServer()).get(`/api/chats/${matchId}`).set('Cookie', x.cookie).expect(200)).body;
    expect(info).toMatchObject({ blind: true, other: { photoMode: 'blurred' } });
  });

  it('a message they sent me can be reported; the report keeps a copy of that message only', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'] });
    const y = await make();
    const z = await make();
    const matchId = await matchOf(x, y);
    const [mine] = await db.insert(messages).values({ matchId, senderId: x.id, clientId: randomUUID(), body: 'hi there' }).returning({ id: messages.id });
    const [bad] = await db.insert(messages).values({ matchId, senderId: y.id, clientId: randomUUID(), body: 'something nasty' }).returning({ id: messages.id });
    const post = (u: U, body: object) => request(app.getHttpServer()).post('/api/reports').set('Cookie', u.cookie).send(body);

    // Not theirs, not my chat, or no such message: refused, nothing stored.
    await post(x, { userId: y.id, reason: 'harassment', messageId: mine.id }).expect(404);
    await post(z, { userId: y.id, reason: 'harassment', messageId: bad.id }).expect(404);
    await post(x, { userId: y.id, reason: 'harassment', messageId: 999_999 }).expect(404);
    await post(x, { userId: y.id, reason: 'harassment', messageId: 'abc' }).expect(400);
    expect(await db.select().from(reports)).toHaveLength(0);

    await post(x, { userId: y.id, reason: 'harassment', details: 'see message', messageId: bad.id }).expect(200, { reported: true, already: false });
    const [r] = await db.select().from(reports);
    expect(r).toMatchObject({ reporterId: x.id, reportedId: y.id, messageId: bad.id, messageCopy: 'something nasty', reason: 'harassment' });

    // The admin queue shows the copy.
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, z.id));
    const admin = await app.get(SessionsService).start({ id: z.id, role: 'admin' });
    const queue = (await request(app.getHttpServer()).get('/api/admin/reports').set('Cookie', `oy_at=${admin.access}`).expect(200)).body;
    expect(queue.items[0]).toMatchObject({ messageCopy: 'something nasty', reported: { id: y.id } });
  });

  it('a message report adds its message to my open profile report of the same person', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'] });
    const y = await make();
    const matchId = await matchOf(x, y);
    const [bad] = await db.insert(messages).values({ matchId, senderId: y.id, clientId: randomUUID(), body: 'spam link' }).returning({ id: messages.id });
    const post = (body: object) => request(app.getHttpServer()).post('/api/reports').set('Cookie', x.cookie).send(body);
    await post({ userId: y.id, reason: 'spam' }).expect(200, { reported: true, already: false });
    await post({ userId: y.id, reason: 'spam', messageId: bad.id }).expect(200, { reported: true, already: true });
    const rows = await db.select().from(reports);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ messageId: bad.id, messageCopy: 'spam link' });
  });
});

describe('sockets and sessions', () => {
  it('two api instances still chat (Redis adapter)', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'] });
    const y = await make();
    const matchId = await matchOf(x, y);
    const sx = await connect(x, url, app);
    const sy = await connect(y, url2, app2);
    const got = next<{ body: string }>(sy, 'message:new');
    expect((await send(sx, matchId, 'across instances')).ok).toBe(true);
    expect((await got).body).toBe('across instances');
  }, 30_000);

  it('a ticket works once; a bad ticket is refused', async () => {
    const x = await make();
    const { ticket } = (await request(app.getHttpServer()).post('/api/realtime/ticket').set('Cookie', x.cookie).expect(200)).body;
    const first = io(url, { auth: { ticket }, transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(first);
    await next(first, 'ready');
    // Refused in the handshake: connect_error with a code the client acts on, never `connect`.
    const again = io(url, { auth: { ticket }, transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(again);
    const err = await next<Error & { data?: { code: string } }>(again, 'connect_error');
    expect(err.data).toMatchObject({ code: 'bad_ticket' });
    expect(again.connected).toBe(false);
    await request(app.getHttpServer()).post('/api/realtime/ticket').expect(401);
  });

  it('logout in one tab disconnects that session’s socket; a new match joins live', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'] });
    const y = await make();
    const sx = await connect(x);
    const sy = await connect(y);

    // A match made by shots after both connected: the room is joined without reconnecting.
    await db.update(profiles).set({ completion: 80 });
    await request(app.getHttpServer()).post(`/api/interests/${y.id}`).set('Cookie', x.cookie).expect(200);
    const bell = next(sx, 'notification:new');
    const res = await request(app.getHttpServer()).post(`/api/interests/${x.id}`).set('Cookie', y.cookie).expect(200);
    await bell;
    const matchId = res.body.matchId as string;
    const got = next<{ body: string }>(sy, 'message:new');
    expect((await send(sx, matchId, 'we matched!')).ok).toBe(true);
    expect((await got).body).toBe('we matched!');

    const gone = next(sx, 'disconnect');
    await request(app.getHttpServer()).post('/api/auth/logout').set('Cookie', `oy_rt=${x.refresh}`).expect(200);
    await gone;
    expect(sx.connected).toBe(false);
    expect(sy.connected).toBe(true);
    const [row] = await db.select({ n: count() }).from(messages).where(and(eq(messages.matchId, matchId), eq(messages.senderId, x.id)));
    expect(row.n).toBe(1);
  }, 30_000);

  it('a lost idle database connection does not take the api or its sockets down', async () => {
    const x = await make({ gender: 'man', interestedIn: ['woman'] });
    const y = await make();
    const matchId = await matchOf(x, y);
    const sx = await connect(x);
    // What pg does when Neon closes an idle connection: `error` on the pool. Unhandled, it throws.
    const appPool = (app.get(DB) as { $client: Pool }).$client;
    expect(() => appPool.emit('error', new Error('Connection terminated unexpectedly'))).not.toThrow();
    expect((await send(sx, matchId, 'still alive')).ok).toBe(true);
  });
});
