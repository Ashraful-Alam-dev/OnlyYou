import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { Auth, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { MarkReadDto, PageQuery } from './dto';
import { NotificationsService } from './notifications.service';

/** /api/notifications: the bell. */
@Controller('notifications')
@UseGuards(VerifiedGuard, NotSuspendedGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Auth() auth: AccessClaims, @Query() q: PageQuery) {
    return this.notifications.list(auth.sub, q.cursor, q.limit);
  }

  @Get('unread-count')
  unread(@Auth() auth: AccessClaims) {
    return this.notifications.unreadCount(auth.sub);
  }

  @Post('read')
  @HttpCode(200)
  read(@Auth() auth: AccessClaims, @Body() dto: MarkReadDto) {
    return this.notifications.markRead(auth.sub, dto.ids);
  }
}
