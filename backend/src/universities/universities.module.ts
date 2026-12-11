import { Body, ConflictException, UnprocessableEntityException, Controller, HttpCode, Inject, Logger, Module, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/guards';
import { UniversityRequestDto } from '../auth/dto';
import { emailDomain, isWebmail } from '../common/email-domain';
import { RateLimitService } from '../common/rate-limit';
import { requestMeta } from '../common/request-meta';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { universityRequests } from '../db/schema';
import { findUniversityByEmail } from './university-lookup';

/** "My university isn't listed" (D-006): one open request per domain, admins review it in C4. */
@Controller('universities')
export class UniversitiesController {
  private readonly logger = new Logger('Universities');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly limits: RateLimitService,
  ) {}

  @Public()
  @Post('requests')
  @HttpCode(202)
  async request(@Body() dto: UniversityRequestDto, @Req() req: Request) {
    await this.limits.hit('uni-request', requestMeta(req).ip, 5, 3600);
    if (await findUniversityByEmail(this.db, dto.email)) {
      throw new ConflictException({ message: 'Good news: we already know this university. Just sign up!', code: 'university_known' });
    }
    const domain = emailDomain(dto.email)!;
    if (isWebmail(domain)) {
      throw new UnprocessableEntityException({ message: 'That is a personal email provider, not a university.', code: 'webmail' });
    }
    // A second request for the same domain joins the open one instead of piling up.
    await this.db
      .insert(universityRequests)
      .values({ email: dto.email, domain, universityName: dto.universityName })
      .onConflictDoNothing();
    this.logger.log(`university requested: ${domain} (${dto.universityName})`);
    return { ok: true, message: "Thanks! We'll check your university and email you when it's added." };
  }
}

@Module({ controllers: [UniversitiesController] })
export class UniversitiesModule {}
