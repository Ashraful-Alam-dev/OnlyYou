import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { CoreModule } from './core.module';
import { OcrWorkerModule } from './imports/ocr-worker.module';
import { MailWorkerModule } from './mail/mail-worker.module';
import { EmbeddingsWorkerModule } from './matching/embeddings-worker.module';
import { queueRoot } from './queues/queues';
import { SchedulerModule } from './scheduler/scheduler.module';
import { CloudinaryModule } from './uploads/cloudinary.module';
import { PhotoWorkerModule } from './uploads/photo-worker.module';

/** The worker process: BullMQ processors (mail, ocr, embeddings, photos), the scheduler and every cron. No HTTP. */
@Module({
  imports: [CoreModule, ScheduleModule.forRoot(), queueRoot, CloudinaryModule, MailWorkerModule, OcrWorkerModule, EmbeddingsWorkerModule, PhotoWorkerModule, SchedulerModule],
})
export class WorkerModule {}
