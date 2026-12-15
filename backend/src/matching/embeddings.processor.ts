import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { jobLog } from '../common/job-log';
import { Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { profileEmbeddings, profiles, universities, users } from '../db/schema';
import { bestMatchKey } from '../discover/keys';
import { QUEUE, type EmbedJob } from '../queues/queues';
import { RedisService } from '../redis/redis.service';
import { Embedder } from './embedder';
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
    jobLog('embeddings', `job ${job.id} start: user ${userId} (try ${job.attemptsMade + 1})`, 'worker');
    const [row] = await this.db
      .select({ p: profiles, uni: universities.name, deletedAt: users.deletedAt })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .leftJoin(universities, eq(universities.slug, profiles.universitySlug))
      .where(eq(profiles.userId, userId));
    if (!row || row.deletedAt) {
      jobLog('embeddings', `job ${job.id} skip: user ${userId} gone`, 'worker');
      return 'gone';
    }

    const texts = profileToText({ ...row.p, university: row.uni });
    const hash = sourceHash(this.embedder.model, texts);
    const [current] = await this.db
      .select({ hash: profileEmbeddings.sourceHash })
      .from(profileEmbeddings)
      .where(eq(profileEmbeddings.userId, userId));
    if (current?.hash === hash) {
      // Nothing that goes into the vectors changed (a photo, a setting): mark it fresh for the reconciler.
      await this.db.update(profileEmbeddings).set({ updatedAt: new Date() }).where(eq(profileEmbeddings.userId, userId));
      jobLog('embeddings', `job ${job.id} done: user ${userId} unchanged`, 'worker');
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
    jobLog('embeddings', `job ${job.id} done: user ${userId} embedded in ${Date.now() - started} ms`, 'worker');
    return 'embedded';
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<EmbedJob> | undefined, err: Error) {
    if (job) this.logger.warn(`embed ${job.data.userId} try ${job.attemptsMade} failed: ${err.message}`);
    if (job) jobLog('embeddings', `job ${job.id} FAILED try ${job.attemptsMade}: ${err.message}`, 'worker');
  }
}
