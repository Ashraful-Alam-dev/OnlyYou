import { ConflictException, ForbiddenException, Inject, Injectable, Logger, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { refreshTokens, User, users } from '../db/schema';
import { RealtimeService } from '../realtime/realtime.service';
import { RedisService, redisLog } from '../redis/redis.service';
import { isSuspended, revokedSidKey } from './guards';
import { newRefreshToken, Role, sha256, signAccessToken } from './tokens';

export type SessionTokens = { access: string; refresh: string };
type Meta = { ip: string; userAgent: string | null };

/**
 * Two parallel refreshes (two tabs) with the same token: the first rotates it, the second
 * finds it revoked a moment ago. Inside this window, and while the family still has a live
 * token, that is a race, not theft: answer 409 and let the client retry with the new cookie
 * (the browser already has it). Later, or with no live token left, it is reuse → kill the family.
 */
const RACE_WINDOW_MS = 10_000;

/**
 * Refresh-token sessions (D-020). One login = one family (`sid`). Every refresh revokes the
 * current token and issues the next one in the same family. A revoked token that comes back
 * means someone kept a copy: the whole family dies.
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger('Sessions');
  readonly accessSeconds: number;
  readonly refreshDays: number;
  private readonly secret: string;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    config: ConfigService,
    // Absent in the worker (no sockets there).
    @Optional() private readonly realtime?: RealtimeService,
  ) {
    this.accessSeconds = config.getOrThrow<number>('ACCESS_TOKEN_TTL_SECONDS');
    this.refreshDays = config.getOrThrow<number>('REFRESH_TOKEN_TTL_DAYS');
    this.secret = config.getOrThrow<string>('JWT_ACCESS_SECRET');
  }

  /** New family (a fresh login or a just-verified email). */
  async start(user: Pick<User, 'id' | 'role'>): Promise<SessionTokens> {
    const familyId = randomUUID();
    const refresh = newRefreshToken();
    await this.db.insert(refreshTokens).values({
      userId: user.id,
      familyId,
      tokenHash: sha256(refresh),
      expiresAt: this.refreshExpiry(),
    });
    this.logger.log(`session ${familyId} started for ${user.id}`);
    return { access: await this.access(user.id, user.role, familyId), refresh };
  }

  /** Rotate: the old token is revoked and the next one issued, in one transaction. */
  async rotate(refresh: string, meta: Meta): Promise<SessionTokens> {
    const outcome = await this.db.transaction(async (tx) => {
      // FOR UPDATE: a second refresh with the same token waits here until the first commits,
      // then sees it revoked. Without the lock both could read "active" and both rotate.
      const [row] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, sha256(refresh)))
        .for('update');
      if (!row || row.expiresAt <= new Date()) return { kind: 'invalid' as const };

      if (row.revokedAt) {
        const [live] = await tx
          .select({ id: refreshTokens.id })
          .from(refreshTokens)
          .where(
            and(
              eq(refreshTokens.familyId, row.familyId),
              isNull(refreshTokens.revokedAt),
              gt(refreshTokens.expiresAt, new Date()),
            ),
          )
          .limit(1);
        if (live && Date.now() - row.revokedAt.getTime() < RACE_WINDOW_MS) {
          return { kind: 'race' as const };
        }
        // Reuse of a rotated token: someone has a copy. Revoke every token of the family.
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
        await this.audit.log(
          {
            actorId: row.userId,
            action: 'auth.refresh_reuse',
            targetType: 'session',
            targetId: row.familyId,
            ...meta,
          },
          tx,
        );
        return { kind: 'reuse' as const, familyId: row.familyId };
      }

      const [user] = await tx.select().from(users).where(eq(users.id, row.userId));
      if (!user || user.deletedAt || isSuspended(user)) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(eq(refreshTokens.familyId, row.familyId));
        return { kind: 'blocked' as const, familyId: row.familyId, user };
      }

      const next = newRefreshToken();
      await tx.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.id, row.id));
      await tx.insert(refreshTokens).values({
        userId: row.userId,
        familyId: row.familyId,
        tokenHash: sha256(next),
        expiresAt: this.refreshExpiry(),
      });
      return { kind: 'ok' as const, user, familyId: row.familyId, refresh: next };
    });

    switch (outcome.kind) {
      case 'ok':
        return {
          access: await this.access(outcome.user.id, outcome.user.role, outcome.familyId),
          refresh: outcome.refresh,
        };
      case 'race':
        this.logger.log('parallel refresh: the other request already rotated this token');
        throw new ConflictException({
          message: 'Your session was just refreshed in another tab.',
          code: 'refresh_race',
        });
      case 'reuse':
        this.logger.warn(`refresh token reuse: family ${outcome.familyId} revoked`);
        await this.denyAccess([outcome.familyId]);
        throw new UnauthorizedException({ message: 'Please log in again.', code: 'refresh_reuse' });
      case 'blocked':
        await this.denyAccess([outcome.familyId]);
        if (outcome.user && isSuspended(outcome.user)) {
          throw new ForbiddenException({
            message: `Your account is suspended${outcome.user.suspendReason ? `: ${outcome.user.suspendReason}` : ''}.`,
            code: 'suspended',
          });
        }
        throw new UnauthorizedException({ message: 'Please log in again.', code: 'unauthenticated' });
      default:
        throw new UnauthorizedException({ message: 'Please log in again.', code: 'unauthenticated' });
    }
  }

  /** The family of this refresh token (logout), or null if the token is unknown. */
  async familyOf(refresh: string): Promise<{ familyId: string; userId: string } | null> {
    const [row] = await this.db
      .select({ familyId: refreshTokens.familyId, userId: refreshTokens.userId })
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, sha256(refresh)));
    return row ?? null;
  }

  /** Logout: this one device. */
  async revokeFamily(familyId: string): Promise<void> {
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
    await this.denyAccess([familyId]);
  }

  /** Logout everywhere, password reset, suspension: every device of the user. */
  async revokeAll(userId: string, tx: Pick<Db, 'update'> = this.db): Promise<string[]> {
    const rows = await tx
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)))
      .returning({ familyId: refreshTokens.familyId });
    const families = [...new Set(rows.map((r) => r.familyId))];
    if (tx === this.db) await this.denyAccess(families);
    return families;
  }

  /**
   * Access tokens can't be recalled, so the family id goes on a Redis deny-list for the access
   * token lifetime; AuthGuard refuses those tokens. After that they have expired anyway.
   */
  async denyAccess(familyIds: string[]): Promise<void> {
    if (familyIds.length === 0) return;
    const redis = await this.redis.ready();
    const multi = redis.multi();
    for (const id of familyIds) multi.set(revokedSidKey(id), '1', 'EX', this.accessSeconds);
    await multi.exec();
    redisLog('SET', `deny-list ${familyIds.length} session famil${familyIds.length === 1 ? 'y' : 'ies'}`);
    // Open chat sockets of those sessions close now, not when they next reconnect.
    this.realtime?.disconnectSessions(familyIds);
  }

  private access(userId: string, role: Role, familyId: string): Promise<string> {
    return signAccessToken(this.secret, { sub: userId, role, sid: familyId }, this.accessSeconds);
  }

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.refreshDays * 86_400_000);
  }
}
