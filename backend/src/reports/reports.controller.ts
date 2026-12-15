import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { RateLimitService } from '../common/rate-limit.service';
import { requestMeta } from '../common/request-meta';
import { ReportDto } from './dto';
import { ReportsService } from './reports.service';

@Controller('reports')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly limits: RateLimitService,
  ) {}

  @Post()
  @HttpCode(200)
  async create(@Auth() auth: AccessClaims, @Body() dto: ReportDto, @Req() req: Request) {
    await this.limits.hit('report', auth.sub, 10, 24 * 3600);
    return this.reports.report(auth.sub, dto, requestMeta(req));
  }
}
