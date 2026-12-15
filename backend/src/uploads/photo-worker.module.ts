import { Module } from '@nestjs/common';
import { EmbeddingsQueueModule } from '../matching/embeddings-queue.module';
import { ProfilesService } from '../profiles/profiles.service';
import { registerQueues } from '../queues/queues';
import { PhotoIntakeService } from './photo-intake.service';
import { PhotoProcessor } from './photos.processor';

@Module({
  imports: [registerQueues('photos'), EmbeddingsQueueModule],
  // ProfilesService directly (not ProfilesModule): the worker has no auth or HTTP controllers.
  providers: [ProfilesService, PhotoIntakeService, PhotoProcessor],
})
export class PhotoWorkerModule {}
