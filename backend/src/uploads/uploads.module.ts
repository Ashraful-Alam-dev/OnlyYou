import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ImportsModule } from '../imports/imports.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { registerQueues } from '../queues/queues';
import { PhotoIntakeService } from './photo-intake.service';
import { PhotosController, UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';

@Module({
  imports: [AuthModule, ProfilesModule, ImportsModule, registerQueues('photos')],
  controllers: [UploadsController, PhotosController],
  providers: [UploadsService, PhotoIntakeService],
})
export class UploadsModule {}
