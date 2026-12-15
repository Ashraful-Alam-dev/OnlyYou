import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { DiscoverService } from './discover.service';
import { DiscoverQuery } from './dto';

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
