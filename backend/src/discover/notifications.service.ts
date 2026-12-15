import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { notifications } from '../db/schema';
import { ProfilesService } from '../profiles/profiles.service';
import { RedisService } from '../redis/redis.service';
import { unreadKey } from './keys';

/** The bell badge is asked on every page change and focus: cached briefly, dropped on any change. */
const UNREAD_TTL = 60;

/** Notifications whose actor is blocked either way are never shown (blocked users vanish everywhere). */
const notBlocked = (me: string) => sql`NOT EXISTS (
  SELECT 1 FROM blocks b
  WHERE (b.blocker_id = ${me} AND b.blocked_id = ${notifications.actorId})
     OR (b.blocker_id = ${notifications.actorId} AND b.blocked_id = ${me}))`;

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly profiles: ProfilesService,
    private readonly redis: RedisService,
  ) {}

  /** GET /notifications: newest first, keyset on the id. A shot names its sender (D-025). */
  async list(me: string, cursor?: string, limit = 20) {
    const before = cursor === undefined ? null : Number(cursor);
    if (before !== null && (!Number.isSafeInteger(before) || before < 1)) throw new BadRequestException('Bad cursor.');
    const take = Math.min(Math.max(Math.trunc(limit) || 20, 1), 50);
    const rows = await this.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, me), notBlocked(me), before ? sql`${notifications.id} < ${before}` : undefined))
      .orderBy(sql`${notifications.id} DESC`)
      .limit(take + 1);
    const more = rows.length > take;
    const page = more ? rows.slice(0, take) : rows;
    const items = await Promise.all(
      page.map(async (n) => {
        // A match sees match-level photos; anyone else is seen as a stranger would see them.
        const actor = n.actorId ? await this.profiles.miniCard(n.actorId, n.type === 'match' ? 'match' : 'admirer') : null;
        if (n.actorId && !actor) return null; // the sender is gone (deleted, suspended, hidden)
        return { id: n.id, type: n.type, read: n.readAt !== null, createdAt: n.createdAt, data: n.data, actor };
      }),
    );
    return { items: items.filter(Boolean), nextCursor: more ? String(page[page.length - 1].id) : null };
  }

  /** The bell badge (capped at 99: the badge never shows more). */
  unreadCount(me: string): Promise<{ count: number }> {
    return this.redis.getOrSet(unreadKey(me), UNREAD_TTL, async () => {
      const res = await this.db.execute<{ count: number }>(sql`
        SELECT count(*)::int AS count FROM (
          SELECT 1 FROM ${notifications}
          WHERE ${notifications.userId} = ${me} AND ${notifications.readAt} IS NULL AND ${notBlocked(me)}
          LIMIT 99) x`);
      return { count: res.rows[0]?.count ?? 0 };
    });
  }

  /** Mark some (or, with no ids, all) of my notifications read. */
  async markRead(me: string, ids?: number[]): Promise<{ count: number }> {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.userId, me),
          isNull(notifications.readAt),
          ids && ids.length ? inArray(notifications.id, ids) : undefined,
        ),
      );
    await this.redis.invalidate(unreadKey(me));
    return this.unreadCount(me);
  }
}
