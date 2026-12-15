import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { jobLog } from '../common/job-log';
import { QUEUE, type MailJob } from '../queues/queues';
import { BrevoMailer } from './brevo-mailer.service';

/** Worker: one `mail` job = one email. */
@Processor(QUEUE.mail)
export class MailProcessor extends WorkerHost {
  constructor(private readonly mailer: BrevoMailer) {
    super();
  }

  async process(job: Job<MailJob>): Promise<void> {
    // The job holds an email address and a code: only the purpose goes in the log.
    jobLog('mail', `job ${job.id} start: ${job.data.purpose} email (try ${job.attemptsMade + 1})`, 'worker');
    await this.mailer.sendOtp(job.data);
    jobLog('mail', `job ${job.id} done: ${job.data.purpose} email sent`, 'worker');
  }
}
