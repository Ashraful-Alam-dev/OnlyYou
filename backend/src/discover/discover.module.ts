import { Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AuthModule } from '../auth/auth.module';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { requestMeta } from '../common/request-meta';
import { objective } from '../db/schema';
import { ProfilesModule } from '../profiles/profiles.module';
import { DiscoverService, NEAR_VALUES } from './discover.service';
import { InterestsService } from './interests.service';
import { NotificationsService } from './notifications.service';

class DiscoverQuery {
  @IsOptional() @IsIn(objective.enumValues) objective?: string;
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
  @IsOptional() @IsIn(NEAR_VALUES) near?: string;
}

class PageQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

class MarkReadDto {
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsInt({ each: true }) ids?: number[];
}

const uuid = new ParseUUIDPipe();

/** /api/discover: the list of people (system_design.md §4.4). */
@Controller('discover')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class DiscoverController {
  constructor(private readonly discover: DiscoverService) {}

  @Get()
  list(@Auth() auth: AccessClaims, @Query() q: DiscoverQuery) {
    return this.discover.page(auth.sub, q);
  }
}

/** Shots, matches and blocks. */
@Controller()
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class InterestsController {
  constructor(private readonly interests: InterestsService) {}

  @Post('interests/:userId')
  @HttpCode(200)
  shoot(@Auth() auth: AccessClaims, @Param('userId', uuid) userId: string, @Req() req: Request) {
    return this.interests.shoot(auth.sub, userId, requestMeta(req));
  }

  @Get('interests/left')
  async left(@Auth() auth: AccessClaims) {
    return { shotsLeft: await this.interests.shotsLeft(auth.sub) };
  }

  @Get('matches')
  matches(@Auth() auth: AccessClaims) {
    return this.interests.matches(auth.sub);
  }

  @Delete('matches/:matchId')
  @HttpCode(204)
  unmatch(@Auth() auth: AccessClaims, @Param('matchId', uuid) matchId: string, @Req() req: Request) {
    return this.interests.unmatch(auth.sub, matchId, requestMeta(req));
  }

  @Get('blocks')
  async blocked(@Auth() auth: AccessClaims) {
    return { items: await this.interests.blocked(auth.sub) };
  }

  @Post('blocks/:userId')
  @HttpCode(204)
  block(@Auth() auth: AccessClaims, @Param('userId', uuid) userId: string, @Req() req: Request) {
    return this.interests.block(auth.sub, userId, requestMeta(req));
  }

  @Delete('blocks/:userId')
  @HttpCode(204)
  unblock(@Auth() auth: AccessClaims, @Param('userId', uuid) userId: string) {
    return this.interests.unblock(auth.sub, userId);
  }
}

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

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [DiscoverController, InterestsController, NotificationsController],
  providers: [DiscoverService, InterestsService, NotificationsService],
  exports: [DiscoverService],
})
export class DiscoverModule {}
