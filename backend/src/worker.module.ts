import { Injectable, Logger, Module } from '@nestjs/common';
import { Cron, ScheduleModule } from '@nestjs/schedule';
import { CoreModule } from './core.module';

/** C1 placeholder cron: proves the scheduler runs in the worker only, in Asia/Dhaka time. */
@Injectable()
class HeartbeatCron {
  private readonly logger = new Logger('Scheduler');

  @Cron('0 */10 * * * *', { name: 'heartbeat', timeZone: 'Asia/Dhaka' })
  beat() {
    this.logger.log('worker heartbeat (real jobs arrive in C4 and C8)');
  }
}

/** The worker process: BullMQ processors (from C4) and every cron. No HTTP. */
@Module({
  imports: [CoreModule, ScheduleModule.forRoot()],
  providers: [HeartbeatCron],
})
export class WorkerModule {}
