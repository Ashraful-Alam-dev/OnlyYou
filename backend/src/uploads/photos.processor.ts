import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUE, type PhotoJob } from '../queues/queues';
import { PhotoIntakeService } from './photo-intake.service';

/**
 * Worker: one `photos` job = one uploaded photo to check and attach. A few run at once, so
 * several photos picked together are done together; the profile row lock inside attachPhoto
 * keeps one user's jobs from racing for the same slot.
 */
@Processor(QUEUE.photos, { concurrency: 4 })
export class PhotoProcessor extends WorkerHost {
  private readonly logger = new Logger('PhotoJobs');

  constructor(private readonly intake: PhotoIntakeService) {
    super();
  }

  async process(job: Job<PhotoJob>): Promise<'ready' | 'failed' | 'skipped'> {
    const { uploadId } = job.data;
    const started = Date.now();
    this.logger.log(`job ${job.id} start: upload ${uploadId} (try ${job.attemptsMade + 1})`);
    const out = await this.intake.process(uploadId);
    this.logger.log(`job ${job.id} ${out}: upload ${uploadId} in ${Date.now() - started} ms`);
    return out;
  }

  /** Cloudinary or the database stayed down through every try: the page stops waiting. */
  @OnWorkerEvent('failed')
  async onFailed(job: Job<PhotoJob> | undefined, err: Error) {
    if (!job) return;
    this.logger.warn(`job ${job.id} try ${job.attemptsMade} failed: ${err.message}`);
    if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
    this.logger.error(`job ${job.id} gave up: upload ${job.data.uploadId}`);
    // The upload stays pending; the hourly orphan cleanup removes the file.
    await this.intake.setStatus(job.data.uploadId, {
      status: 'failed',
      code: 'try_again',
      message: "We couldn't add that photo right now. Please try again.",
    });
  }
}
