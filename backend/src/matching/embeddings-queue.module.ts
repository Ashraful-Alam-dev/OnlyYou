import { Module } from '@nestjs/common';
import { registerQueues } from '../queues/queues';
import { EmbeddingsQueue } from './embeddings-queue.service';

@Module({
  imports: [registerQueues('embeddings')],
  providers: [EmbeddingsQueue],
  exports: [EmbeddingsQueue],
})
export class EmbeddingsQueueModule {}
