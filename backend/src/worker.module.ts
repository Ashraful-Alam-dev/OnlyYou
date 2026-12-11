import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { CoreModule } from './core.module';
import { OcrWorkerModule } from './imports/ocr.processor';
import { MailWorkerModule } from './mail/mail.module';
import { EmbeddingsWorkerModule } from './matching/embeddings.processor';
import { queueRoot } from './queues/queues';
import { SchedulerModule } from './scheduler/scheduler';
import { CloudinaryModule } from './uploads/cloudinary.service';

/** The worker process: BullMQ processors (mail, ocr, embeddings), the scheduler and every cron. No HTTP. */
@Module({
  imports: [CoreModule, ScheduleModule.forRoot(), queueRoot, CloudinaryModule, MailWorkerModule, OcrWorkerModule, EmbeddingsWorkerModule, SchedulerModule],
})
export class WorkerModule {}
