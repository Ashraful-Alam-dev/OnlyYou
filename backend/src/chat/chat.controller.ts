import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { ChatService } from './chat.service';
import { HistoryQuery, ReadDto } from './dto';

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
  constructor(private readonly chat: ChatService) {}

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
  read(@Auth() auth: AccessClaims, @Param('matchId', uuid) matchId: string, @Body() dto: ReadDto) {
    return this.chat.markReadAndNotify(auth.sub, matchId, dto.upToId);
  }
}
