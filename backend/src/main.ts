import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { keepAliveOnStrayErrors } from './common/error.filter';

keepAliveOnStrayErrors('API');

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  const port = app.get(ConfigService).getOrThrow<number>('API_PORT');
  await app.listen(port);
  Logger.log(`OnlyYou API listening on http://localhost:${port}/api`, 'Bootstrap');
}

bootstrap().catch((err: Error) => {
  // A bad env var or a taken port must stop the process, not leave it half-alive.
  Logger.error(err.message, undefined, 'Bootstrap');
  process.exit(1);
});
