import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, Module } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { QUEUE, registerQueues, type EmbedJob } from '../queues/queues';

/** Edits within this window are folded into one embedding run (system_design §4.6). */
export const EMBED_DEBOUNCE_MS = 30_000;
export const embedDedupeId = (userId: string) => `emb-${userId}`;

/** The api side: ask the worker to (re)embed a profile after it changed. */
@Injectable()
export class EmbeddingsQueue {
  private readonly logger = new Logger('EmbeddingsQueue');

  constructor(@InjectQueue(QUEUE.embeddings) readonly queue: Queue<EmbedJob>) {}

  /**
   * Debounced: a second edit inside 30 s replaces the waiting job and restarts its timer, so
   * typing a bio in three saves embeds once. The job reads the profile when it runs, so the
   * latest text always wins. A lost job is caught by the worker's reconciler.
   */
  async request(userId: string): Promise<void> {
    try {
      await this.queue.add(
        'embed',
        { userId },
        {
          delay: EMBED_DEBOUNCE_MS,
          deduplication: { id: embedDedupeId(userId), ttl: EMBED_DEBOUNCE_MS, extend: true, replace: true },
        },
      );
    } catch (err) {
      // Redis down must not fail a profile save: the reconciler re-queues stale embeddings.
      this.logger.warn(`embed job for ${userId} not queued: ${(err as Error).message}`);
    }
  }
}

@Module({
  imports: [registerQueues('embeddings')],
  providers: [EmbeddingsQueue],
  exports: [EmbeddingsQueue],
})
export class EmbeddingsQueueModule {}
