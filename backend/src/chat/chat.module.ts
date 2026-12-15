import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { ChatController, RealtimeController } from './chat.controller';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [RealtimeController, ChatController],
  providers: [ChatService, ChatGateway],
})
export class ChatModule {}
