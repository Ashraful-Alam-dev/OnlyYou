import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  SetMetadata,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { User, users } from '../db/schema';
import { RedisService, redisLog } from '../redis/redis.service';
import { readAccessCookie } from './cookies';
import { AccessClaims, Role, verifyAccessToken } from './tokens';

type AuthedRequest = Request & { auth?: AccessClaims; account?: User };

const PUBLIC = 'oy:public';
const ROLES = 'oy:roles';

/** The route needs no login (sign-up, login, health, …). */
export const Public = () => SetMetadata(PUBLIC, true);
/** Only these roles may call the route. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
/** The signed-in user's claims: `@Auth() auth: AccessClaims`. */
export const Auth = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>().auth!,
);

/** Redis key that kills every access token of one refresh family before it expires. */
export const revokedSidKey = (sid: string) => `revoked-sid:${sid}`;

/**
 * On for every route (APP_GUARD); `@Public()` turns it off. A valid access cookie whose family
 * was not logged out → `req.auth`. Logout writes the family id to Redis for the access-token
 * lifetime, so "log out everywhere" works now, not in 15 minutes. Redis down → 503 (fail closed).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger('AuthGuard');

  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [ctx.getHandler(), ctx.getClass()])) {
      return true;
    }
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = readAccessCookie(req);
    const claims = token
      ? await verifyAccessToken(this.config.getOrThrow('JWT_ACCESS_SECRET'), token)
      : null;
    if (!claims) throw new UnauthorizedException({ message: 'Please log in.', code: 'unauthenticated' });

    let revoked: number;
    try {
      revoked = await (await this.redis.ready()).exists(revokedSidKey(claims.sid));
      redisLog('EXISTS', `${revokedSidKey(claims.sid)} -> ${revoked ? 'revoked' : 'ok'}`);
    } catch (err) {
      this.logger.warn(`session check unavailable: ${(err as Error).message}`);
      throw new ServiceUnavailableException('OnlyYou is a little busy right now. Please try again in a moment.');
    }
    if (revoked) throw new UnauthorizedException({ message: 'Please log in.', code: 'unauthenticated' });

    req.auth = claims;
    return true;
  }
}

/** `@Roles('admin')` routes: the role comes from the signed access token. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (!roles?.length) return true;
    const role = ctx.switchToHttp().getRequest<AuthedRequest>().auth?.role;
    if (!role || !roles.includes(role)) throw new ForbiddenException('Admins only.');
    return true;
  }
}

/**
 * Member-only routes (discover, shots, matches, profile, chat, uploads, reports): admins run the
 * platform, they don't date on it. The role comes from the signed access token, no database.
 */
@Injectable()
export class MembersOnlyGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const role = ctx.switchToHttp().getRequest<AuthedRequest>().auth?.role;
    if (role === 'admin') {
      throw new ForbiddenException({ message: 'Admins use the admin dashboard, not the member app.', code: 'members_only' });
    }
    return true;
  }
}

/** Loads the user row once per request (shared by the account guards below). */
@Injectable()
export class AccountLoader {
  constructor(@Inject(DB) private readonly db: Db) {}

  async load(req: AuthedRequest): Promise<User> {
    if (req.account) return req.account;
    if (!req.auth) throw new UnauthorizedException({ message: 'Please log in.', code: 'unauthenticated' });
    const [row] = await this.db.select().from(users).where(eq(users.id, req.auth.sub));
    if (!row || row.deletedAt) throw new UnauthorizedException({ message: 'Please log in.', code: 'unauthenticated' });
    req.account = row;
    return row;
  }
}

/** The email was verified. (Sessions are only issued after verification; this is the backstop.) */
@Injectable()
export class VerifiedGuard implements CanActivate {
  constructor(private readonly accounts: AccountLoader) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const user = await this.accounts.load(ctx.switchToHttp().getRequest());
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({ message: 'Please verify your email first.', code: 'email_unverified' });
    }
    return true;
  }
}

export const isSuspended = (u: Pick<User, 'status' | 'suspendedUntil'>, now = new Date()) =>
  u.status === 'suspended' && (u.suspendedUntil === null || u.suspendedUntil > now);

/** Not suspended right now. */
@Injectable()
export class NotSuspendedGuard implements CanActivate {
  constructor(private readonly accounts: AccountLoader) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const user = await this.accounts.load(ctx.switchToHttp().getRequest());
    if (isSuspended(user)) {
      throw new ForbiddenException({
        message: `Your account is suspended${user.suspendReason ? `: ${user.suspendReason}` : ''}.`,
        code: 'suspended',
        until: user.suspendedUntil,
      });
    }
    return true;
  }
}
