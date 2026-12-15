import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { DiscoverController } from './discover.controller';
import { DiscoverService } from './discover.service';
import { InterestsController } from './interests.controller';
import { InterestsService } from './interests.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [DiscoverController, InterestsController, NotificationsController],
  providers: [DiscoverService, InterestsService, NotificationsService],
  exports: [DiscoverService],
})
export class DiscoverModule {}
