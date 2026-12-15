import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsOptional } from 'class-validator';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { BestMatchService } from './best-match.service';

export class BestMatchDto {
  /** true = skip the cache (counts as a fresh search) */
  @IsOptional() @IsBoolean() refresh?: boolean;
}

/** /api/match/best */
@Controller('match')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class BestMatchController {
  constructor(private readonly best: BestMatchService) {}

  @Post('best')
  @HttpCode(200)
  find(@Auth() auth: AccessClaims, @Body() dto: BestMatchDto) {
    return this.best.find(auth.sub, dto.refresh === true);
  }
}
