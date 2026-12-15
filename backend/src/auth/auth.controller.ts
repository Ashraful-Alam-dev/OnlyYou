import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RateLimitService } from '../common/rate-limit.service';
import { requestMeta } from '../common/request-meta';
import { AuthService } from './auth.service';
import { clearSessionCookies, readRefreshCookie, setSessionCookies } from './cookies';
import { ForgotDto, LoginDto, ResendOtpDto, ResetDto, SignupDto, VerifyEmailDto } from './dto';
import { Auth, NotSuspendedGuard, Public } from './guards';
import { SessionsService, SessionTokens } from './sessions.service';
import type { AccessClaims } from './tokens';

const HOUR = 3600;

/** /api/auth/*: sign up, email OTP, login, refresh, logout, password reset (C2, D-020). */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    private readonly limits: RateLimitService,
  ) {}

  @Public()
  @Post('signup')
  @HttpCode(201)
  async signup(@Body() dto: SignupDto, @Req() req: Request) {
    await this.limits.hit('signup', requestMeta(req).ip, 5, HOUR);
    return this.auth.signup(dto);
  }

  @Public()
  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(@Body() dto: VerifyEmailDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const meta = requestMeta(req);
    // Each code allows 5 tries (in the DB); this stops one IP spraying guesses across many emails.
    await this.limits.hit('otp-ip', meta.ip, 30, 15 * 60);
    const { tokens, userId } = await this.auth.verifyEmail(dto, meta);
    this.setCookies(res, tokens);
    return this.auth.me(userId);
  }

  @Public()
  @Post('resend-otp')
  @HttpCode(200)
  async resend(@Body() dto: ResendOtpDto) {
    await this.limits.hit('resend-min', dto.email, 1, 60);
    await this.limits.hit('resend-hour', dto.email, 5, HOUR);
    await this.auth.resendVerify(dto.email);
    return { ok: true, message: 'If that account is waiting for a code, a new one is on its way.' };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const meta = requestMeta(req);
    await this.limits.hit('login', `${meta.ip}:${dto.email}`, 5, 15 * 60);
    const { tokens, userId } = await this.auth.login(dto, meta);
    this.setCookies(res, tokens);
    return this.auth.me(userId);
  }

  /** Reads only the refresh cookie (Path=/api/auth), so it works after the access token expired. */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readRefreshCookie(req);
    if (!token) {
      clearSessionCookies(res);
      // Thrown, not sent: with passthrough, Nest would also try to send whatever we return.
      throw new UnauthorizedException({ message: 'Please log in.', code: 'unauthenticated' });
    }
    try {
      this.setCookies(res, await this.sessions.rotate(token, requestMeta(req)));
      return { ok: true };
    } catch (err) {
      // A parallel tab won the race: keep the cookies it set. Anything else: we're logged out.
      if ((err as { getStatus?: () => number }).getStatus?.() !== 409) clearSessionCookies(res);
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // The refresh cookie (Path=/api/auth) reaches this route, and names the family to end.
    await this.auth.logout(readRefreshCookie(req), requestMeta(req));
    clearSessionCookies(res);
    return { ok: true };
  }

  @Post('logout-all')
  @HttpCode(200)
  async logoutAll(@Auth() auth: AccessClaims, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const ended = await this.auth.logoutEverywhere(auth.sub, requestMeta(req));
    clearSessionCookies(res);
    return { ok: true, sessionsEnded: ended };
  }

  @Public()
  @Post('forgot')
  @HttpCode(200)
  async forgot(@Body() dto: ForgotDto, @Req() req: Request) {
    await this.limits.hit('forgot-ip', requestMeta(req).ip, 10, HOUR);
    await this.limits.hit('forgot', dto.email, 3, HOUR);
    await this.auth.forgot(dto.email);
    // Same answer for every email: nobody can probe who has an account.
    return { ok: true, message: 'If that email has an account, a reset code is on its way.' };
  }

  @Public()
  @Post('reset')
  @HttpCode(200)
  async reset(@Body() dto: ResetDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const meta = requestMeta(req);
    await this.limits.hit('otp-ip', meta.ip, 30, 15 * 60);
    await this.auth.reset(dto, meta);
    clearSessionCookies(res);
    return { ok: true, message: 'Password changed. Every device was logged out; log in with the new one.' };
  }

  @Get('me')
  @UseGuards(NotSuspendedGuard)
  me(@Auth() auth: AccessClaims) {
    return this.auth.me(auth.sub);
  }

  private setCookies(res: Response, tokens: SessionTokens) {
    setSessionCookies(res, tokens, {
      accessSeconds: this.sessions.accessSeconds,
      refreshDays: this.sessions.refreshDays,
    });
  }
}
