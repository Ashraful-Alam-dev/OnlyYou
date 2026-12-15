import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EmbeddingsQueueModule } from '../matching/embeddings-queue.module';
import { MeController, ProfileOptionsController, UsersController } from './profiles.controller';
import { ProfilesService } from './profiles.service';

@Module({
  imports: [AuthModule, EmbeddingsQueueModule],
  controllers: [MeController, UsersController, ProfileOptionsController],
  providers: [ProfilesService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
