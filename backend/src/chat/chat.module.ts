import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { AuthModule } from '../auth/auth.module';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { ProfilesModule } from '../profiles/profiles.module';
import { RealtimeService } from '../realtime/realtime.service';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

class HistoryQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) before?: number;
  /** catch up after a reconnect: messages newer than this id */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) after?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

class ReadDto {
  @Type(() => Number) @IsInt() @Min(0) upToId!: number;
}

const uuid = new ParseUUIDPipe();

/** /api/realtime/ticket: the socket's one-time pass (D-011). */
@Controller('realtime')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class RealtimeController {
  constructor(private readonly chat: ChatService) {}

  @Post('ticket')
  @HttpCode(200)
  ticket(@Auth() auth: AccessClaims) {
    return this.chat.ticket(auth.sub, auth.sid);
  }
}

/** /api/chats: the list, history and read marks. Sending is over the socket only. */
@Controller('chats')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  list(@Auth() auth: AccessClaims) {
    return this.chat.list(auth.sub);
  }

  /** How many chats have something unread (the header badge). */
  @Get('unread-count')
  async unread(@Auth() auth: AccessClaims) {
    return { count: await this.chat.unreadChats(auth.sub) };
  }

  @Get(':matchId')
  info(@Auth() auth: AccessClaims, @Param('matchId', uuid) matchId: string) {
    return this.chat.info(auth.sub, matchId);
  }

  @Get(':matchId/messages')
  history(@Auth() auth: AccessClaims, @Param('matchId', uuid) matchId: string, @Query() q: HistoryQuery) {
    return this.chat.history(auth.sub, matchId, q);
  }

  @Post(':matchId/read')
  @HttpCode(200)
  async read(@Auth() auth: AccessClaims, @Param('matchId', uuid) matchId: string, @Body() dto: ReadDto) {
    const lastReadId = await this.chat.markRead(auth.sub, matchId, dto.upToId);
    this.realtime.toMatch(matchId, 'message:read', { matchId, userId: auth.sub, upToId: lastReadId });
    this.realtime.toUser(auth.sub, 'chats:changed', { matchId });
    return { lastReadId };
  }
}

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [RealtimeController, ChatController],
  providers: [ChatService, ChatGateway],
})
export class ChatModule {}
