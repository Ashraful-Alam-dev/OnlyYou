import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AccountLoader, AuthGuard, NotSuspendedGuard, RolesGuard, VerifiedGuard } from './guards';
import { OtpService } from './otp.service';
import { SessionsService } from './sessions.service';

/**
 * Every route needs a valid session unless it says @Public() (AuthGuard runs first, then
 * RolesGuard). Verified/NotSuspended guards are added per route with @UseGuards.
 */
@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    OtpService,
    SessionsService,
    AccountLoader,
    VerifiedGuard,
    NotSuspendedGuard,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [SessionsService, AccountLoader, VerifiedGuard, NotSuspendedGuard],
})
export class AuthModule {}
