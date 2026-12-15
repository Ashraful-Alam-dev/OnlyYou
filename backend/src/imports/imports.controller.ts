import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { ImportsService } from './imports.service';

/** /api/me/imports/:id: poll the reading, then review. */
@Controller('me/imports')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get(':id')
  view(@Auth() auth: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.imports.view(auth.sub, id);
  }
}
