import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { auditLogs } from '../db/schema';

export type AuditEntry = {
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  data?: Record<string, unknown>;
  ip?: string | null;
  userAgent?: string | null;
};

/** Something that can run an insert: the Db itself or a transaction inside it. */
type Executor = Pick<Db, 'insert'>;

/**
 * Append-only audit log (D-015). Pass the transaction of the action, so the action and its
 * log row commit together or not at all.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(@Inject(DB) private readonly db: Db) {}

  async log(entry: AuditEntry, tx: Executor = this.db): Promise<void> {
    await tx.insert(auditLogs).values({
      actorId: entry.actorId ?? null,
      actorRole: entry.actorRole ?? null,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      data: entry.data ?? {},
      ip: entry.ip ?? null,
      userAgent: entry.userAgent?.slice(0, 300) ?? null,
    });
    this.logger.log(`${entry.action}${entry.targetId ? ` ${entry.targetType}:${entry.targetId}` : ''}`);
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
