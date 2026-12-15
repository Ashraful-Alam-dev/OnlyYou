import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { jobLog } from '../common/job-log';
import { QUEUE, type MailJob } from '../queues/queues';

export type OtpMail = { to: string; name: string; code: string; purpose: 'verify' | 'reset'; minutes: number };

/**
 * The api side of email: adds a `mail` job and returns at once. The worker sends it through
 * Brevo with retries (D-023 said the direct call from C2 moves here). Tests replace this
 * provider, so they never queue or send real email.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');

  constructor(@InjectQueue(QUEUE.mail) private readonly queue: Queue<MailJob>) {}

  /** true when the email is queued. Never throws: the user can always press "Resend". */
  async sendOtp(mail: OtpMail): Promise<boolean> {
    try {
      await this.queue.add('otp', mail);
      this.logger.log(`${mail.purpose} email queued`);
      jobLog('mail', `${mail.purpose} email queued`, 'queue');
      return true;
    } catch (err) {
      this.logger.warn(`mail queue unavailable: ${(err as Error).message}`);
      return false;
    }
  }
}
