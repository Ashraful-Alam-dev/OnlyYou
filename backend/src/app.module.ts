import { Module } from '@nestjs/common';
import { CoreModule } from './core.module';
import { HealthModule } from './health/health.module';

/** The api process: HTTP (and WebSocket from C7). It adds jobs but never runs them. */
@Module({
  imports: [CoreModule, HealthModule],
})
export class AppModule {}
