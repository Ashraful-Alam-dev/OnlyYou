import { ConflictException, Inject, Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { UniversityRequestDto } from '../auth/dto';
import { emailDomain, isWebmail } from '../common/email-domain';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { universityRequests } from '../db/schema';
import { ADMIN_VERSION } from '../discover/keys';
import { RedisService } from '../redis/redis.service';
import { findUniversityByEmail } from './university-lookup';

/** "My university isn't listed" (D-006): one open request per domain, admins review it in C4. */
@Injectable()
export class UniversitiesService {
  private readonly logger = new Logger('Universities');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly redis: RedisService,
  ) {}

  async request(dto: UniversityRequestDto) {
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
    await this.redis.bump(ADMIN_VERSION); // the admin requests list shows it at once
    this.logger.log(`university requested: ${domain} (${dto.universityName})`);
    return { ok: true, message: "Thanks! We'll check your university and email you when it's added." };
  }
}
