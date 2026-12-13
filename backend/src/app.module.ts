import { Module } from '@nestjs/common';
import { CoreModule } from './core.module';
import { ImportsModule } from './imports/imports.service';
import { queueRoot } from './queues/queues';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { MailModule } from './mail/mail.module';
import { ProfilesModule } from './profiles/profiles.module';
import { CloudinaryModule } from './uploads/cloudinary.service';
import { UploadsModule } from './uploads/uploads.module';
import { UniversitiesModule } from './universities/universities.module';
import { DiscoverModule } from './discover/discover.module';
import { MatchingModule } from './matching/best-match';
import { AdminModule } from './admin/admin.module';
import { ReportsModule } from './reports/reports.module';
import { ChatModule } from './chat/chat.module';
import { RealtimeModule } from './realtime/realtime.service';

/** The api process: HTTP and WebSocket (chat). It adds jobs but never runs them. */
@Module({
  imports: [
    CoreModule,
    RealtimeModule,
    queueRoot,
    AuditModule,
    MailModule,
    CloudinaryModule,
    AuthModule,
    HealthModule,
    UniversitiesModule,
    ProfilesModule,
    UploadsModule,
    ImportsModule,
    DiscoverModule,
    MatchingModule,
    ReportsModule,
    AdminModule,
    ChatModule,
  ],
})
export class AppModule {}
