import { Module } from '@nestjs/common';
import { registerQueues } from '../queues/queues';
import { OcrReconciler } from './ocr-reconciler.service';
import { OcrProcessor } from './ocr.processor';

@Module({
  imports: [registerQueues('ocr')],
  providers: [OcrProcessor, OcrReconciler],
})
export class OcrWorkerModule {}
