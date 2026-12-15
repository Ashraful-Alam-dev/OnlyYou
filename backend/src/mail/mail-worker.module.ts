import { Module } from '@nestjs/common';
import { registerQueues } from '../queues/queues';
import { BrevoMailer } from './brevo-mailer.service';
import { MailProcessor } from './mail.processor';

/** worker: send them. */
@Module({ imports: [registerQueues('mail')], providers: [BrevoMailer, MailProcessor] })
export class MailWorkerModule {}
