import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SessionsService } from '../auth/sessions.service';
import { CloudinaryModule } from '../uploads/cloudinary.module';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [AuditModule, CloudinaryModule],
  // SessionsService ends sessions on auto suspend; without sockets here its realtime part is a no-op.
  providers: [SchedulerService, SessionsService],
  exports: [SchedulerService],
})
export class SchedulerModule {}
