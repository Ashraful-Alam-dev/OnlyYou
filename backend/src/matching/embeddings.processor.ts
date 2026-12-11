import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Module, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Job, Queue } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { profileEmbeddings, profiles, universities, users } from '../db/schema';
import { bestMatchKey } from '../discover/keys';
import { QUEUE, registerQueues, type EmbedJob } from '../queues/queues';
import { RedisService } from '../redis/redis.module';
import { Embedder } from './embedder';
import { embedDedupeId } from './embeddings.queue';
import { profileToText, sourceHash } from './profile-text';

/** pgvector's text form: '[0.1,0.2,…]'. */
export const toVectorLiteral = (v: number[]) => `[${v.join(',')}]`;

/**
 * Worker side of best match (system_design §4.6): turn a profile into its two texts and, only if
 * they changed since the last run (`source_hash`), into two vectors in `profile_embeddings`.
 */
@Processor(QUEUE.embeddings, { concurrency: 1 })
export class EmbeddingsProcessor extends WorkerHost {
  private readonly logger = new Logger('Embeddings');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly embedder: Embedder,
    private readonly redis: RedisService,
  ) {
    super();
  }

  /** Returns what happened, for the tests and the log. */
  async process(job: Job<EmbedJob>): Promise<'embedded' | 'unchanged' | 'gone'> {
    const { userId } = job.data;
    const [row] = await this.db
      .select({ p: profiles, uni: universities.name, deletedAt: users.deletedAt })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .leftJoin(universities, eq(universities.slug, profiles.universitySlug))
      .where(eq(profiles.userId, userId));
    if (!row || row.deletedAt) return 'gone';

    const texts = profileToText({ ...row.p, university: row.uni });
    const hash = sourceHash(this.embedder.model, texts);
    const [current] = await this.db
      .select({ hash: profileEmbeddings.sourceHash })
      .from(profileEmbeddings)
      .where(eq(profileEmbeddings.userId, userId));
    if (current?.hash === hash) {
      // Nothing that goes into the vectors changed (a photo, a setting): mark it fresh for the reconciler.
      await this.db.update(profileEmbeddings).set({ updatedAt: new Date() }).where(eq(profileEmbeddings.userId, userId));
      return 'unchanged';
    }

    const started = Date.now();
    const [selfVec, seekVec] = await this.embedder.embed([texts.self, texts.seek]);
    const values = { selfVec, seekVec, model: this.embedder.model, sourceHash: hash, updatedAt: new Date() };
    await this.db
      .insert(profileEmbeddings)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: profileEmbeddings.userId, set: values });
    await this.redis.invalidate(bestMatchKey(userId));
    this.logger.log(`embedded ${userId} in ${Date.now() - started} ms`);
    return 'embedded';
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<EmbedJob> | undefined, err: Error) {
    if (job) this.logger.warn(`embed ${job.data.userId} try ${job.attemptsMade} failed: ${err.message}`);
  }
}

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
    return stale.rows.length;
  }
}

@Module({
  imports: [registerQueues('embeddings')],
  providers: [Embedder, EmbeddingsProcessor, EmbeddingsReconciler],
})
export class EmbeddingsWorkerModule {}
