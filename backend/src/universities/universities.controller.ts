import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { UniversityRequestDto } from '../auth/dto';
import { Public } from '../auth/guards';
import { RateLimitService } from '../common/rate-limit.service';
import { requestMeta } from '../common/request-meta';
import { UniversitiesService } from './universities.service';

/** /api/universities/requests: "My university isn't listed". */
@Controller('universities')
export class UniversitiesController {
  constructor(
    private readonly universities: UniversitiesService,
    private readonly limits: RateLimitService,
  ) {}

  @Public()
  @Post('requests')
  @HttpCode(202)
  async request(@Body() dto: UniversityRequestDto, @Req() req: Request) {
    await this.limits.hit('uni-request', requestMeta(req).ip, 5, 3600);
    return this.universities.request(dto);
  }
}
