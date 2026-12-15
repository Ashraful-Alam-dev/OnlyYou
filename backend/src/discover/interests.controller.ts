import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { requestMeta } from '../common/request-meta';
import { InterestsService } from './interests.service';

const uuid = new ParseUUIDPipe();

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
