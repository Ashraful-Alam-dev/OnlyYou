import { Inject, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { matches, messages, notifications, profiles, reports, users } from '../db/schema';
import { ADMIN_STATS_KEY, ADMIN_VERSION } from '../discover/keys';
import { ProfilesService } from '../profiles/profiles.service';
import { RedisService } from '../redis/redis.service';
import type { ReportDto } from './dto';

/** Distinct open reporters in 24 h that hide a profile until an admin looks (D-018). */
export const AUTO_HIDE_REPORTERS = 3;

/**
 * Anyone can report a profile; a match can also report a message they got (system_design §4.8).
 * A message report stores a copy of that one message, so admins review it without ever reading
 * the chat (D-018).
 */
@Injectable()
export class ReportsService {
  private readonly logger = new Logger('Reports');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly profiles: ProfilesService,
    private readonly redis: RedisService,
  ) {}

  async report(me: string, dto: ReportDto, meta: { ip: string; userAgent: string | null }) {
    if (dto.userId === me) throw new UnprocessableEntityException({ message: "You can't report yourself.", code: 'self' });
    const [target] = await this.db.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, dto.userId));
    if (!target) throw new NotFoundException('This profile is not available.');
    const message = dto.messageId ? await this.reportableMessage(me, dto.userId, dto.messageId) : null;

    const out = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(reports)
        .values({
          reporterId: me,
          reportedId: dto.userId,
          reason: dto.reason,
          details: dto.details?.trim() || null,
          messageId: message?.id ?? null,
          messageCopy: message?.body ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: reports.id });
      // One open report per pair: a second one changes nothing, except that a message report
      // adds its message to an open profile report that has none yet.
      if (!row) {
        if (message) {
          await tx
            .update(reports)
            .set({ messageId: message.id, messageCopy: message.body })
            .where(and(eq(reports.reporterId, me), eq(reports.reportedId, dto.userId), eq(reports.status, 'open'), sql`${reports.messageId} IS NULL`));
        }
        return { reported: true, already: true, autoHidden: false };
      }
      await this.audit.log({ actorId: me, actorRole: 'user', action: 'report.created', targetType: 'user', targetId: dto.userId, data: { reportId: row.id, reason: dto.reason, ...(message ? { messageId: message.id } : {}) }, ...meta }, tx);

      // Serialise reports on the same person, so the 3rd reporter hides them exactly once.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'report:' + dto.userId}))`);
      const [{ n }] = (
        await tx.execute<{ n: string }>(sql`
          SELECT count(DISTINCT reporter_id) AS n FROM reports
          WHERE reported_id = ${dto.userId} AND status = 'open' AND created_at > now() - interval '24 hours'
        `)
      ).rows;
      let autoHidden = false;
      if (Number(n) >= AUTO_HIDE_REPORTERS && target.role !== 'admin') {
        const hid = await tx
          .update(profiles)
          .set({ hiddenAt: new Date() })
          .where(and(eq(profiles.userId, dto.userId), sql`${profiles.hiddenAt} IS NULL`))
          .returning({ id: profiles.userId });
        if (hid.length) {
          autoHidden = true;
          await this.audit.log({ actorRole: 'system', action: 'report.auto_hide', targetType: 'user', targetId: dto.userId, data: { reporters: Number(n) } }, tx);
          const admins = await tx.select({ id: users.id }).from(users).where(and(eq(users.role, 'admin'), sql`${users.deletedAt} IS NULL`));
          if (admins.length) {
            await tx.insert(notifications).values(admins.map((a) => ({ userId: a.id, type: 'system' as const, actorId: dto.userId, data: { kind: 'auto_hide', reporters: Number(n) } })));
          }
        }
      }
      return { reported: true, already: false, autoHidden };
    });
    if (!out.already) {
      // A new open report: the admin reports list and the open-reports number change.
      await this.redis.invalidate(ADMIN_STATS_KEY);
      await this.redis.bump(ADMIN_VERSION);
    }
    if (out.autoHidden) {
      await this.profiles.invalidate(dto.userId);
      this.logger.warn(`user ${dto.userId} auto-hidden after ${AUTO_HIDE_REPORTERS} reports`);
    }
    return { reported: true, already: out.already };
  }

  /** The message must be theirs, sent to me in one of my matches (open or since closed). */
  private async reportableMessage(me: string, them: string, messageId: number) {
    const [m] = await this.db
      .select({ id: messages.id, body: messages.body })
      .from(messages)
      .innerJoin(matches, eq(matches.id, messages.matchId))
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.senderId, them),
          sql`(${matches.userA} = ${me} OR ${matches.userB} = ${me})`,
        ),
      );
    if (!m) throw new NotFoundException({ message: 'That message is not available.', code: 'no_message' });
    return m;
  }
}
