import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { keepAliveOnStrayErrors } from './common/error.filter';
import { WorkerModule } from './worker.module';

/** The worker: no HTTP, only jobs and cron. OCR and embeddings run here, never in the api (D-002). */
keepAliveOnStrayErrors('Worker');

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  Logger.log('OnlyYou worker started (cron in Asia/Dhaka)', 'Worker');
}

bootstrap().catch((err: Error) => {
  // A bad env var or a taken port must stop the process, not leave it half-alive.
  Logger.error(err.message, undefined, 'Bootstrap');
  process.exit(1);
});
