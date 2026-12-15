import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { jobLog } from '../common/job-log';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { QUEUE, type EmbedJob } from '../queues/queues';
import { Embedder } from './embedder';
import { embedDedupeId } from './embeddings-queue.service';

/**
 * Safety net: profiles with no embedding, an embedding older than the profile, or one from
 * another model are queued again (lost job, worker down, model switch). Same dedupe id as the
 * api, so a job that is already waiting is not doubled.
 */
@Injectable()
export class EmbeddingsReconciler implements OnApplicationBootstrap {
  private readonly logger = new Logger('EmbeddingsReconciler');

  constructor(
    @Inject(DB) private readonly db: Db,
    @InjectQueue(QUEUE.embeddings) private readonly queue: Queue<EmbedJob>,
    private readonly embedder: Embedder,
  ) {}

  onApplicationBootstrap() {
    this.run().catch((err: Error) => this.logger.warn(`start-up reconcile failed: ${err.message}`));
  }

  @Cron('30 */5 * * * *', { name: 'embeddings-reconcile', timeZone: 'Asia/Dhaka' })
  async run(): Promise<number> {
    // A minute of grace: the api's own debounced job (30 s) gets to run first.
    const stale = await this.db.execute<{ user_id: string }>(sql`
      SELECT p.user_id
      FROM profiles p
      JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL
      LEFT JOIN profile_embeddings e ON e.user_id = p.user_id
      WHERE (e.user_id IS NULL OR e.updated_at < p.updated_at OR e.model <> ${this.embedder.model})
        AND p.updated_at < now() - interval '1 minute'
      ORDER BY p.updated_at
      LIMIT 500
    `);
    for (const { user_id } of stale.rows) {
      await this.queue.add('embed', { userId: user_id }, { deduplication: { id: embedDedupeId(user_id) } });
    }
    if (stale.rows.length) this.logger.log(`${stale.rows.length} profiles queued for embedding`);
    jobLog('embeddings-reconcile', `tick: ${stale.rows.length} stale profile(s) queued`, 'worker');
    return stale.rows.length;
  }
}
