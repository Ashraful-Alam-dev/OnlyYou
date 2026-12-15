import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Queue } from 'bullmq';
import { and, eq, inArray, lt } from 'drizzle-orm';
import { jobLog } from '../common/job-log';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { pdfImports } from '../db/schema';
import { QUEUE, type OcrJob } from '../queues/queues';
import { ocrJobId } from './imports.service';

/**
 * Safety net: an import whose job was lost (Redis restarted, the api crashed between the commit
 * and `queue.add`) is queued again. Same job id, so a job that still exists is not doubled.
 */
@Injectable()
export class OcrReconciler implements OnApplicationBootstrap {
  private readonly logger = new Logger('OcrReconciler');

  constructor(
    @Inject(DB) private readonly db: Db,
    @InjectQueue(QUEUE.ocr) private readonly queue: Queue<OcrJob>,
  ) {}

  /** Once at start-up (the worker may have been down), then every 5 minutes. */
  onApplicationBootstrap() {
    this.run().catch((err: Error) => this.logger.warn(`start-up reconcile failed: ${err.message}`));
  }

  @Cron('0 */5 * * * *', { name: 'ocr-reconcile', timeZone: 'Asia/Dhaka' })
  async run() {
    jobLog('ocr-reconcile', 'tick: looking for imports with no job', 'worker');
    const stale = await this.db
      .select({ id: pdfImports.id, status: pdfImports.status })
      .from(pdfImports)
      .where(
        and(
          inArray(pdfImports.status, ['queued', 'running']),
          lt(pdfImports.createdAt, new Date(Date.now() - 5 * 60_000)),
        ),
      )
      .limit(50);
    jobLog('ocr-reconcile', `${stale.length} stale import(s)`, 'worker');
    for (const s of stale) {
      const job = await this.queue.getJob(ocrJobId(s.id));
      if (job && !(await job.isFailed())) continue; // still waiting or running
      if (job) await job.remove();
      // Three lost runs: give up instead of looping forever.
      const [row] = await this.db.select({ attempts: pdfImports.attempts }).from(pdfImports).where(eq(pdfImports.id, s.id));
      if (row && row.attempts >= 3) {
        await this.db
          .update(pdfImports)
          .set({ status: 'failed', error: 'We could not read that PDF.', finishedAt: new Date() })
          .where(eq(pdfImports.id, s.id));
        continue;
      }
      await this.queue.add('read', { importId: s.id }, { jobId: ocrJobId(s.id) });
      this.logger.warn(`import ${s.id} had no job (${s.status}): queued again`);
    }
  }
}
