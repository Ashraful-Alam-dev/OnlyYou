import { Module } from '@nestjs/common';
import { registerQueues } from '../queues/queues';
import { Embedder } from './embedder';
import { EmbeddingsProcessor } from './embeddings.processor';
import { EmbeddingsReconciler } from './embeddings-reconciler.service';

@Module({
  imports: [registerQueues('embeddings')],
  providers: [Embedder, EmbeddingsProcessor, EmbeddingsReconciler],
})
export class EmbeddingsWorkerModule {}
