import { Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { matchReads, messages } from '../db/schema';
import { ProfilesService } from '../profiles/profiles.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RedisService, redisLog } from '../redis/redis.service';

export const MAX_BODY = 2000;
const TICKET_TTL = 60;
const PRESENCE_TTL = 60;
const PAGE = 50;

export type ChatMessage = { id: number; matchId: string; senderId: string; clientId: string; body: string; createdAt: string };

/** One active match I am part of, as the chat needs it. */
export type Membership = { matchId: string; me: string; other: string; blind: boolean };

type MessageRow = { id: string | number; match_id: string; sender_id: string; client_id: string; body: string; created_at: string | Date };

const ICEBREAKERS = [
  'Cha or coffee, and how many cups during exam week? ☕',
  'Best canteen item on your campus, go.',
  'Which teacher would you never want as a group-project partner? 😅',
  'Biryani: Kacchi or Tehari?',
  'What were you doing at 3 AM before your last exam?',
  'Rickshaw, bus, or "I walk, I suffer"?',
  'Your comfort movie when the semester goes badly?',
  'Hall food or home food? Be honest.',
  'Which song is stuck in your head right now?',
  "Cox's Bazar sunrise or Sylhet tea gardens?",
  'If your campus had a secret spot, where would it be?',
  'Monsoon: dancing in the rain or hiding under a blanket?',
];

/** Both accounts usable and nobody blocked anybody: the one rule for "this chat is open". */
const OPEN = sql`
  ua.status = 'active' AND ub.status = 'active' AND ua.deleted_at IS NULL AND ub.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM blocks b
    WHERE (b.blocker_id = m.user_a AND b.blocked_id = m.user_b)
       OR (b.blocker_id = m.user_b AND b.blocked_id = m.user_a)
  )`;

/** Chat for matched pairs only (D-013): membership, messages, read marks, tickets, presence. */
@Injectable()
export class ChatService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly redis: RedisService,
    private readonly profiles: ProfilesService,
    private readonly realtime: RealtimeService,
  ) {}

  // ---------- who may talk ----------

  /**
   * The match must be active, mine, both accounts active and not deleted, and no block either
   * way. Anything else is a 404, so nobody learns why (system_design §8).
   */
  async membership(me: string, matchId: string): Promise<Membership> {
    const res = await this.db.execute<{ other: string; blind: boolean }>(sql`
      SELECT CASE WHEN m.user_a = ${me}::uuid THEN m.user_b ELSE m.user_a END AS other,
             ('blind_date' = ANY(pa.objectives) OR 'blind_date' = ANY(pb.objectives)) AS blind
      FROM matches m
      JOIN users ua ON ua.id = m.user_a
      JOIN users ub ON ub.id = m.user_b
      JOIN profiles pa ON pa.user_id = m.user_a
      JOIN profiles pb ON pb.user_id = m.user_b
      WHERE m.id = ${matchId}::uuid AND m.unmatched_at IS NULL
        AND ${me}::uuid IN (m.user_a, m.user_b)
        AND ${OPEN}
    `);
    const row = res.rows[0];
    if (!row) throw new NotFoundException({ message: 'This chat is closed.', code: 'chat_closed' });
    return { matchId, me, other: row.other, blind: row.blind };
  }

  /** Every active match of mine (the rooms a new socket joins), with the other person. */
  async activeMatches(me: string): Promise<{ id: string; other: string }[]> {
    const res = await this.db.execute<{ id: string; other: string }>(sql`
      SELECT id, CASE WHEN user_a = ${me}::uuid THEN user_b ELSE user_a END AS other
      FROM matches WHERE unmatched_at IS NULL AND ${me}::uuid IN (user_a, user_b)
    `);
    return res.rows;
  }

  // ---------- messages ----------

  /**
   * Stores a message once per (sender, clientId): a retried send after a dropped ack gets the
   * same row back instead of a second message. Membership is checked inside the INSERT, so an
   * unmatch or block that lands between check and write can't sneak a message in.
   */
  async send(me: string, matchId: string, clientId: string, rawBody: string): Promise<{ message: ChatMessage; duplicate: boolean; other: string }> {
    const body = (rawBody ?? '').trim();
    if (!body) throw new UnprocessableEntityException({ message: 'Say something first 🙂', code: 'empty' });
    if (body.length > MAX_BODY) throw new UnprocessableEntityException({ message: `Messages can be ${MAX_BODY} characters at most.`, code: 'too_long' });
    const m = await this.membership(me, matchId);

    const row = await this.db.transaction(async (tx) => {
      const ins = await tx.execute<MessageRow>(sql`
        INSERT INTO messages (match_id, sender_id, client_id, body)
        SELECT ${matchId}::uuid, ${me}::uuid, ${clientId}::uuid, ${body}
        FROM matches m
        JOIN users ua ON ua.id = m.user_a
        JOIN users ub ON ub.id = m.user_b
        WHERE m.id = ${matchId}::uuid AND m.unmatched_at IS NULL AND ${OPEN}
        ON CONFLICT (sender_id, client_id) DO NOTHING
        RETURNING id, match_id, sender_id, client_id, body, created_at
      `);
      const r = ins.rows[0];
      // My own messages are read by me.
      if (r) await this.upsertRead(tx, me, matchId, Number(r.id));
      return r ?? null;
    });
    if (row) return { message: toMessage(row), duplicate: false, other: m.other };

    const [dup] = await this.db.select().from(messages).where(and(eq(messages.senderId, me), eq(messages.clientId, clientId)));
    if (!dup) throw new NotFoundException({ message: 'This chat is closed.', code: 'chat_closed' });
    // The same clientId in another chat is a client bug, not a retry.
    if (dup.matchId !== matchId) throw new UnprocessableEntityException({ message: 'Please try again.', code: 'client_id_reused' });
    return {
      message: { id: Number(dup.id), matchId: dup.matchId, senderId: dup.senderId, clientId: dup.clientId, body: dup.body, createdAt: dup.createdAt.toISOString() },
      duplicate: true,
      other: m.other,
    };
  }

  /**
   * One page of a chat, returned oldest first.
   * - `before`: older history (scrolling up), newest first in pages of `limit`;
   * - `after`: everything newer than the last message the client has (catching up after a
   *   reconnect), oldest first, so nothing sent while offline is lost.
   */
  async history(me: string, matchId: string, opts: { before?: number; after?: number; limit?: number } = {}) {
    await this.membership(me, matchId);
    const limit = Math.min(Math.max(opts.limit ?? PAGE, 1), 100);
    if (opts.after !== undefined) {
      const res = await this.db.execute<MessageRow>(sql`
        SELECT id, match_id, sender_id, client_id, body, created_at FROM messages
        WHERE match_id = ${matchId}::uuid AND id > ${opts.after}
        ORDER BY id ASC LIMIT ${limit + 1}
      `);
      const more = res.rows.length > limit;
      return { items: res.rows.slice(0, limit).map(toMessage), nextBefore: null, more };
    }
    const res = await this.db.execute<MessageRow>(sql`
      SELECT id, match_id, sender_id, client_id, body, created_at FROM messages
      WHERE match_id = ${matchId}::uuid ${opts.before ? sql`AND id < ${opts.before}` : sql``}
      ORDER BY id DESC LIMIT ${limit + 1}
    `);
    const more = res.rows.length > limit;
    const page = res.rows.slice(0, limit).reverse().map(toMessage);
    return { items: page, nextBefore: more ? page[0].id : null, more: false };
  }

  /** Read up to `upToId` (never moves backwards, never past the newest message). Returns my last read id. */
  async markRead(me: string, matchId: string, upToId: number): Promise<number> {
    await this.membership(me, matchId);
    const res = await this.db.execute<{ max: string | null }>(sql`SELECT max(id) AS max FROM messages WHERE match_id = ${matchId}::uuid`);
    const capped = Math.min(upToId, Number(res.rows[0]?.max ?? 0));
    return this.upsertRead(this.db, me, matchId, capped);
  }

  /** markRead, then tell the chat (blue ticks) and my other tabs (badge). */
  async markReadAndNotify(me: string, matchId: string, upToId: number): Promise<{ lastReadId: number }> {
    const lastReadId = await this.markRead(me, matchId, upToId);
    this.realtime.toMatch(matchId, 'message:read', { matchId, userId: me, upToId: lastReadId });
    this.realtime.toUser(me, 'chats:changed', { matchId });
    return { lastReadId };
  }

  private async upsertRead(db: Pick<Db, 'insert'>, me: string, matchId: string, upToId: number): Promise<number> {
    const [row] = await db
      .insert(matchReads)
      .values({ matchId, userId: me, lastReadId: upToId })
      .onConflictDoUpdate({
        target: [matchReads.matchId, matchReads.userId],
        set: { lastReadId: sql`GREATEST(${matchReads.lastReadId}, excluded.last_read_id)` },
      })
      .returning({ lastReadId: matchReads.lastReadId });
    return Number(row.lastReadId);
  }

  // ---------- the chat list and one chat's header ----------

  /** My chats, newest activity first: the other person, last message, unread count, online. */
  async list(me: string) {
    const res = await this.db.execute<{
      match_id: string;
      other: string;
      created_at: string;
      blind: boolean;
      last_id: string | null;
      last_body: string | null;
      last_sender: string | null;
      last_at: string | null;
      unread: string;
    }>(sql`
      SELECT m.id AS match_id,
             CASE WHEN m.user_a = ${me}::uuid THEN m.user_b ELSE m.user_a END AS other,
             m.created_at,
             ('blind_date' = ANY(pa.objectives) OR 'blind_date' = ANY(pb.objectives)) AS blind,
             last.id AS last_id, last.body AS last_body, last.sender_id AS last_sender, last.created_at AS last_at,
             (SELECT count(*) FROM messages x
               WHERE x.match_id = m.id AND x.sender_id <> ${me}::uuid
                 AND x.id > COALESCE((SELECT r.last_read_id FROM match_reads r WHERE r.match_id = m.id AND r.user_id = ${me}::uuid), 0)) AS unread
      FROM matches m
      JOIN users ua ON ua.id = m.user_a
      JOIN users ub ON ub.id = m.user_b
      JOIN profiles pa ON pa.user_id = m.user_a
      JOIN profiles pb ON pb.user_id = m.user_b
      LEFT JOIN LATERAL (
        SELECT id, body, sender_id, created_at FROM messages WHERE match_id = m.id ORDER BY id DESC LIMIT 1
      ) last ON TRUE
      WHERE m.unmatched_at IS NULL AND ${me}::uuid IN (m.user_a, m.user_b) AND ${OPEN}
      ORDER BY COALESCE(last.created_at, m.created_at) DESC
      LIMIT 200
    `);
    const online = await this.onlineMany(res.rows.map((r) => r.other));
    const items = await Promise.all(
      res.rows.map(async (r) => ({
        matchId: r.match_id,
        other: await this.person(r.other),
        blind: r.blind,
        lastMessage: r.last_id
          ? { id: Number(r.last_id), body: r.last_body!, senderId: r.last_sender!, createdAt: new Date(r.last_at!).toISOString() }
          : null,
        unread: Number(r.unread),
        online: online.has(r.other),
        matchedAt: new Date(r.created_at).toISOString(),
      })),
    );
    return { items: items.filter((i) => i.other !== null) };
  }

  /** Chats with at least one unread message (the header badge): one query, no profile lookups. */
  async unreadChats(me: string): Promise<number> {
    const res = await this.db.execute<{ n: string }>(sql`
      SELECT count(*) AS n FROM matches m
      JOIN users ua ON ua.id = m.user_a
      JOIN users ub ON ub.id = m.user_b
      WHERE m.unmatched_at IS NULL AND ${me}::uuid IN (m.user_a, m.user_b) AND ${OPEN}
        AND EXISTS (
          SELECT 1 FROM messages x
          WHERE x.match_id = m.id AND x.sender_id <> ${me}::uuid
            AND x.id > COALESCE((SELECT r.last_read_id FROM match_reads r WHERE r.match_id = m.id AND r.user_id = ${me}::uuid), 0)
        )
    `);
    return Number(res.rows[0]?.n ?? 0);
  }

  /** One chat's header: who, photo mode, icebreakers, the other side's read mark. */
  async info(me: string, matchId: string) {
    const m = await this.membership(me, matchId);
    const [read] = await this.db
      .select({ lastReadId: matchReads.lastReadId })
      .from(matchReads)
      .where(and(eq(matchReads.matchId, matchId), eq(matchReads.userId, m.other)));
    const other = await this.person(m.other);
    if (!other) throw new NotFoundException({ message: 'This chat is closed.', code: 'chat_closed' });
    return {
      matchId,
      other,
      online: (await this.onlineMany([m.other])).size > 0,
      blind: m.blind,
      /** the other side's read mark, for "Seen" */
      theirLastReadId: Number(read?.lastReadId ?? 0),
      icebreakers: icebreakers(matchId),
    };
  }

  /** Name + photo only; a blind date stays blurred after the match (D-029). */
  private person(userId: string) {
    return this.profiles.miniCard(userId, 'match');
  }

  // ---------- WebSocket tickets (D-011) and presence ----------

  /** A random single-use ticket, 60 s, for the socket handshake. */
  async ticket(userId: string, sid: string): Promise<{ ticket: string; expiresIn: number }> {
    const ticket = randomBytes(24).toString('base64url');
    await (await this.redis.ready()).set(ticketKey(ticket), JSON.stringify({ userId, sid }), 'EX', TICKET_TTL);
    redisLog('SET', `socket ticket for ${userId} ttl=${TICKET_TTL}s`);
    return { ticket, expiresIn: TICKET_TTL };
  }

  /** GETDEL: a ticket works exactly once. */
  async redeem(ticket: unknown): Promise<{ userId: string; sid: string } | null> {
    if (typeof ticket !== 'string' || ticket.length < 20 || ticket.length > 64) return null;
    const raw = await (await this.redis.ready()).getdel(ticketKey(ticket));
    redisLog('GETDEL', `socket ticket -> ${raw ? 'redeemed' : 'unknown/used'}`);
    return raw ? (JSON.parse(raw) as { userId: string; sid: string }) : null;
  }

  async setOnline(userId: string): Promise<void> {
    await (await this.redis.ready()).set(`presence:${userId}`, '1', 'EX', PRESENCE_TTL);
    redisLog('SET', `presence:${userId} ttl=${PRESENCE_TTL}s`);
  }

  async setOffline(userId: string): Promise<void> {
    await (await this.redis.ready()).del(`presence:${userId}`);
    redisLog('DEL', `presence:${userId}`);
  }

  async onlineMany(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    try {
      const vals = await (await this.redis.ready()).mget(ids.map((id) => `presence:${id}`));
      redisLog('MGET', `presence of ${ids.length} user(s), ${vals.filter((v) => v !== null).length} online`);
      return new Set(ids.filter((_, i) => vals[i] !== null));
    } catch {
      return new Set();
    }
  }
}

/** The ticket itself never sits in Redis: only its hash names the key. */
const ticketKey = (t: string) => `wst:${createHash('sha256').update(t).digest('hex')}`;

const toMessage = (r: MessageRow): ChatMessage => ({
  id: Number(r.id),
  matchId: r.match_id,
  senderId: r.sender_id,
  clientId: r.client_id,
  body: r.body,
  createdAt: new Date(r.created_at).toISOString(),
});

/** 3 icebreakers per chat, the same ones every time you open it. */
export function icebreakers(matchId: string): string[] {
  const h = createHash('sha256').update(matchId).digest();
  const out: string[] = [];
  for (let i = 0; out.length < 3; i++) {
    const pick = ICEBREAKERS[h[i] % ICEBREAKERS.length];
    if (!out.includes(pick)) out.push(pick);
  }
  return out;
}
