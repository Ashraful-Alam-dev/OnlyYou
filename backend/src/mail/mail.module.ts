import { Global, Module } from '@nestjs/common';
import { registerQueues } from '../queues/queues';
import { MailService } from './mail.service';

/** api: queue emails. */
@Global()
@Module({ imports: [registerQueues('mail')], providers: [MailService], exports: [MailService] })
export class MailModule {}
