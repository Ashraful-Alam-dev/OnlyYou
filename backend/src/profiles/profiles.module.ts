import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, UseGuards } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EmbeddingsQueueModule } from '../matching/embeddings.queue';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, Public, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { UpdateProfileDto, UpdateSettingsDto } from './dto';
import { ProfilesService } from './profiles.service';

/** /api/me/*: my own profile and settings. */
@Controller('me')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class MeController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('profile')
  mine(@Auth() auth: AccessClaims) {
    return this.profiles.mine(auth.sub);
  }

  @Patch('profile')
  update(@Auth() auth: AccessClaims, @Body() dto: UpdateProfileDto) {
    return this.profiles.update(auth.sub, dto);
  }

  @Patch('settings')
  settings(@Auth() auth: AccessClaims, @Body() dto: UpdateSettingsDto) {
    return this.profiles.updateSettings(auth.sub, dto);
  }
}

/** /api/users/:id: someone else's profile, through the privacy filter. */
@Controller('users')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class UsersController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get(':id')
  view(@Auth() auth: AccessClaims, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.profiles.publicView(auth.sub, id);
  }
}

/** /api/profiles/options: divisions, districts and enum choices for the forms. */
@Controller('profiles')
export class ProfileOptionsController {
  constructor(private readonly profiles: ProfilesService) {}

  @Public()
  @Get('options')
  options() {
    return this.profiles.options();
  }
}

@Module({
  imports: [AuthModule, EmbeddingsQueueModule],
  controllers: [MeController, UsersController, ProfileOptionsController],
  providers: [ProfilesService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
