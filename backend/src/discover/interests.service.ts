import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { dhakaToday } from '../common/dhaka-time';
import { TooManyRequestsException } from '../common/rate-limit.service';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { blocks, interests, matches, notifications, profiles, users } from '../db/schema';
import { RedisService, redisLog } from '../redis/redis.service';
import { ProfilesService } from '../profiles/profiles.service';
import { dhakaMidnightAfter } from './cursor';
import { DiscoverService } from './discover.service';
import { bestMatchKey, discoverKeys, unreadKey } from './keys';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from '../realtime/realtime.service';

export const SHOTS_PER_DAY = 20;
const shotsKey = (userId: string, day: string) => `shots:${userId}:${day}`;
const pair = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);

export type ShotResult = { matched: boolean; matchId: string | null; shotsLeft: number };


/** Who did it from where, for the audit log. */
type Meta = { ip?: string | null; userAgent?: string | null };

@Injectable()
export class InterestsService {
  private readonly logger = new Logger('Interests');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly redis: RedisService,
    private readonly profiles: ProfilesService,
    private readonly discover: DiscoverService,
    // Absent in the worker (no sockets there).
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /**
   * POST /interests/:id (system_design.md §4.5). Idempotent: a repeated shot changes nothing and
   * costs no quota. The ordered pair is locked first, so two mutual shots at the same moment
   * still see each other and make exactly one match.
   */
  async shoot(me: string, target: string, meta: Meta = {}): Promise<ShotResult> {
    if (me === target) throw new UnprocessableEntityException({ message: "You can't shoot your shot at yourself. Self-love is great, though.", code: 'self' });
    await this.discover.viewer(me);
    await this.assertReachable(me, target);

    const day = dhakaToday();
    const existing = await this.state(me, target);
    if (existing.shot) return { ...existing, shotsLeft: await this.shotsLeft(me, day) };

    const used = await this.countShot(me, day);
    if (used > SHOTS_PER_DAY) {
      await this.uncountShot(me, day);
      throw new TooManyRequestsException(
        Math.max(1, dhakaMidnightAfter(day) - Math.floor(Date.now() / 1000)),
        `That's ${SHOTS_PER_DAY} shots today. Cupid needs to rest his arm. New shots at midnight.`,
      );
    }

    const result = await this.db.transaction(async (tx) => {
      const [a, b] = pair(me, target);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${a} || ${b}))`);
      const inserted = await tx.insert(interests).values({ fromId: me, toId: target }).onConflictDoNothing().returning();
      if (inserted.length === 0) return null; // a parallel identical request won
      await this.audit?.log({ actorId: me, actorRole: 'user', action: 'shot.sent', targetType: 'user', targetId: target, ...meta }, tx);
      const [back] = await tx
        .select({ x: sql`1` })
        .from(interests)
        .where(and(eq(interests.fromId, target), eq(interests.toId, me)));
      if (!back) {
        await tx.insert(notifications).values({ userId: target, type: 'interest', actorId: me });
        return { matched: false, matchId: null };
      }
      // A pair that unmatched earlier and shoots again gets its match row back.
      const [match] = await tx
        .insert(matches)
        .values({ userA: a, userB: b })
        .onConflictDoUpdate({
          target: [matches.userA, matches.userB],
          set: { unmatchedAt: null, createdAt: sql`now()` },
          setWhere: sql`${matches.unmatchedAt} IS NOT NULL`,
        })
        .returning({ id: matches.id });
      const matchId = match?.id ?? (await this.activeMatchId(me, target, tx));
      if (match) {
        await this.audit?.log(
          { actorId: me, actorRole: 'user', action: 'match.created', targetType: 'match', targetId: matchId ?? undefined, data: { users: [a, b] }, ...meta },
          tx,
        );
        await tx.insert(notifications).values([
          { userId: target, type: 'match', actorId: me, data: { matchId } },
          { userId: me, type: 'match', actorId: target, data: { matchId } },
        ]);
      }
      return { matched: true, matchId };
    });

    if (!result) await this.uncountShot(me, day);
    await this.redis.invalidate(...discoverKeys(me), ...discoverKeys(target), ...(result ? [unreadKey(target), unreadKey(me)] : []));
    // Push after the commit: the bell refreshes now; a match opens its chat room for both.
    if (result) {
      this.realtime?.toUser(target, 'notification:new', { type: result.matched ? 'match' : 'interest' });
      if (result.matched && result.matchId) {
        this.realtime?.toUser(me, 'notification:new', { type: 'match' });
        this.realtime?.openMatch(result.matchId, [me, target]);
        for (const u of [me, target]) this.realtime?.toUser(u, 'chats:changed', { matchId: result.matchId });
      }
    }
    const out = result ?? (await this.state(me, target));
    this.logger.log(`shot ${me} → ${target}${out.matched ? ' (match)' : ''}`);
    return { matched: out.matched, matchId: out.matchId, shotsLeft: Math.max(0, SHOTS_PER_DAY - used + (result ? 0 : 1)) };
  }

  /** 404 unless I may see them right now (the same rules as opening their profile). */
  private async assertReachable(me: string, target: string): Promise<void> {
    const model = await this.profiles.readModel(target);
    const relation = await this.profiles.relation(me, target);
    const gone =
      !model || relation === 'blocked' || !model.visible || model.hidden || (model.paused && relation === 'stranger');
    if (gone) throw new NotFoundException('This profile is not available.');
  }

  /** Did I shoot at them, and do we have an active match? */
  async state(me: string, target: string): Promise<{ shot: boolean; matched: boolean; matchId: string | null }> {
    const [shot] = await this.db
      .select({ x: sql`1` })
      .from(interests)
      .where(and(eq(interests.fromId, me), eq(interests.toId, target)));
    const matchId = await this.activeMatchId(me, target);
    return { shot: Boolean(shot), matched: matchId !== null, matchId };
  }

  private async activeMatchId(x: string, y: string, tx: Pick<Db, 'select'> = this.db): Promise<string | null> {
    const [a, b] = pair(x, y);
    const [m] = await tx
      .select({ id: matches.id })
      .from(matches)
      .where(and(eq(matches.userA, a), eq(matches.userB, b), isNull(matches.unmatchedAt)));
    return m?.id ?? null;
  }

  // ---------- the daily counter (Redis, resets at Dhaka midnight) ----------

  private async countShot(me: string, day: string): Promise<number> {
    try {
      const redis = await this.redis.ready();
      const key = shotsKey(me, day);
      const [[, used]] = (await redis.multi().incr(key).expireat(key, dhakaMidnightAfter(day)).exec()) as [[null, number]];
      redisLog('INCR', `${key} -> ${used}`);
      return used;
    } catch (err) {
      // Fail closed like every other limit (system_design §9).
      this.logger.warn(`shot counter unavailable: ${(err as Error).message}`);
      throw new ServiceUnavailableException('OnlyYou is a little busy right now. Please try again in a moment.');
    }
  }

  private async uncountShot(me: string, day: string): Promise<void> {
    await (await this.redis.ready()).decr(shotsKey(me, day)).catch(() => undefined);
    redisLog('DECR', shotsKey(me, day));
  }

  async shotsLeft(me: string, day = dhakaToday()): Promise<number> {
    try {
      const used = Number(await (await this.redis.ready()).get(shotsKey(me, day))) || 0;
      redisLog('GET', `${shotsKey(me, day)} -> ${used}`);
      return Math.max(0, SHOTS_PER_DAY - used);
    } catch {
      return SHOTS_PER_DAY;
    }
  }

  // ---------- block, unmatch, my matches ----------

  /** Block: they vanish from my lists and I from theirs, both ways; any match and shots end. */
  async block(me: string, target: string, meta: Meta = {}): Promise<void> {
    if (me === target) throw new UnprocessableEntityException({ message: "You can't block yourself.", code: 'self' });
    const [exists] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, target));
    if (!exists) throw new NotFoundException('This profile is not available.');
    const [a, b] = pair(me, target);
    const closed = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${a} || ${b}))`);
      await tx.insert(blocks).values({ blockerId: me, blockedId: target }).onConflictDoNothing();
      const ended = await tx
        .update(matches)
        .set({ unmatchedAt: new Date() })
        .where(and(eq(matches.userA, a), eq(matches.userB, b), isNull(matches.unmatchedAt)))
        .returning({ id: matches.id });
      await this.dropShots(tx, me, target);
      await this.audit?.log(
        { actorId: me, actorRole: 'user', action: 'user.blocked', targetType: 'user', targetId: target, data: { endedMatches: ended.map((m) => m.id) }, ...meta },
        tx,
      );
      return ended;
    });
    for (const m of closed) this.realtime?.closeMatch(m.id, [me, target]);
    await this.redis.invalidate(...discoverKeys(me), ...discoverKeys(target), bestMatchKey(me), bestMatchKey(target), unreadKey(me), unreadKey(target));
    this.logger.log(`block ${me} → ${target}`);
  }

  async unblock(me: string, target: string): Promise<void> {
    await this.db.delete(blocks).where(and(eq(blocks.blockerId, me), eq(blocks.blockedId, target)));
    await this.redis.invalidate(...discoverKeys(me), ...discoverKeys(target), unreadKey(me), unreadKey(target));
  }

  /** People I blocked (for the settings page). Names only. */
  async blocked(me: string) {
    return this.db
      .select({ id: blocks.blockedId, name: profiles.name, blockedAt: blocks.createdAt })
      .from(blocks)
      .innerJoin(profiles, eq(profiles.userId, blocks.blockedId))
      .where(eq(blocks.blockerId, me))
      .orderBy(sql`${blocks.createdAt} DESC`);
  }

  /** Unmatch: the match ends and both shots are forgotten, so either can start over later. */
  async unmatch(me: string, matchId: string, meta: Meta = {}): Promise<void> {
    const ended = await this.db.transaction(async (tx) => {
      const [m] = await tx
        .update(matches)
        .set({ unmatchedAt: new Date() })
        .where(and(eq(matches.id, matchId), isNull(matches.unmatchedAt), or(eq(matches.userA, me), eq(matches.userB, me))))
        .returning();
      if (!m) return null;
      await this.dropShots(tx, m.userA, m.userB);
      await this.audit?.log(
        { actorId: me, actorRole: 'user', action: 'match.ended', targetType: 'match', targetId: m.id, data: { users: [m.userA, m.userB], by: 'unmatch' }, ...meta },
        tx,
      );
      return m;
    });
    if (!ended) throw new NotFoundException('That match was not found.');
    await this.redis.invalidate(...discoverKeys(ended.userA), ...discoverKeys(ended.userB));
    this.realtime?.closeMatch(ended.id, [ended.userA, ended.userB]);
    this.logger.log(`unmatch ${matchId} by ${me}`);
  }

  private async dropShots(tx: Pick<Db, 'delete'>, x: string, y: string) {
    await tx
      .delete(interests)
      .where(or(and(eq(interests.fromId, x), eq(interests.toId, y)), and(eq(interests.fromId, y), eq(interests.toId, x))));
  }

  /** My active matches, newest first, each with the other person's name and thumbnail. */
  async matches(me: string) {
    const rows = await this.db
      .select({ id: matches.id, userA: matches.userA, userB: matches.userB, createdAt: matches.createdAt })
      .from(matches)
      .where(and(isNull(matches.unmatchedAt), or(eq(matches.userA, me), eq(matches.userB, me))))
      .orderBy(sql`${matches.createdAt} DESC`)
      .limit(200);
    const out = await Promise.all(
      rows.map(async (m) => {
        const other = m.userA === me ? m.userB : m.userA;
        const user = await this.profiles.miniCard(other, 'match');
        return user ? { matchId: m.id, createdAt: m.createdAt, user } : null;
      }),
    );
    return { items: out.filter(Boolean) };
  }
}
