import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { ageOn, dhakaToday, isRealDate } from '../common/dhaka-time';
import { emailDomain, isWebmail } from '../common/email-domain';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { profiles, universities, users } from '../db/schema';
import { MailService } from '../mail/mail.service';
import { profileCompletion } from '../profiles/completion';
import { findUniversityByEmail } from '../universities/university-lookup';
import type { LoginDto, ResetDto, SignupDto, VerifyEmailDto } from './dto';
import { isSuspended } from './guards';
import { OtpService } from './otp.service';
import { hashPassword, verifyPassword } from './password';
import { SessionsService, SessionTokens } from './sessions.service';

type Meta = { ip: string; userAgent: string | null };

/** Runs one argon2 verify even for unknown emails, so response time doesn't reveal who has an account. */
let dummyHash: Promise<string> | null = null;

@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');
  private readonly minAge: number;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly otp: OtpService,
    private readonly sessions: SessionsService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.minAge = config.getOrThrow<number>('MIN_AGE');
  }

  /**
   * Creates an unverified account and emails a code. The email domain decides the university
   * (D-006). A second sign-up with the same, still unverified, email replaces the details:
   * only the inbox owner can ever verify it, so nothing is lost.
   */
  async signup(dto: SignupDto): Promise<{ email: string; university: string; emailSent: boolean }> {
    const university = await findUniversityByEmail(this.db, dto.email);
    if (!university) {
      const domain = emailDomain(dto.email);
      const webmail = isWebmail(domain);
      throw new UnprocessableEntityException({
        message: webmail
          ? 'Please use your university email, not a personal one.'
          : "We don't know this university email yet. Ask us to add your university!",
        code: 'university_unknown',
        domain,
        requestable: !webmail,
      });
    }
    if (!isRealDate(dto.dob)) {
      throw new UnprocessableEntityException({ message: 'That date of birth is not a real date.', code: 'dob_invalid' });
    }
    if (ageOn(dto.dob, dhakaToday()) < this.minAge) {
      throw new UnprocessableEntityException({
        message: `OnlyYou is for adults only. You must be ${this.minAge} or older.`,
        code: 'underage',
      });
    }

    const passwordHash = await hashPassword(dto.password);
    const completion = profileCompletion({
      name: dto.name,
      dob: dto.dob,
      gender: null,
      department: null,
      division: null,
      district: null,
      session: null,
      phone: dto.phone ?? null,
      emailVerified: false,
      profession: null,
      hobbies: [],
      bio: null,
      lifeThoughts: null,
      objectives: [],
      interestedIn: [],
      partnerPreferences: null,
      photoPositions: [],
    }).total;
    const profile = {
      name: dto.name,
      dob: dto.dob,
      phone: dto.phone ?? null,
      universitySlug: university.slug,
      completion,
    };

    const code = await this.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(users).where(eq(users.email, dto.email)).for('update');
      if (existing?.emailVerifiedAt || existing?.deletedAt) {
        throw new ConflictException({
          message: 'This email already has an account. Log in instead?',
          code: 'email_taken',
        });
      }
      if (existing) {
        await tx.update(users).set({ passwordHash }).where(eq(users.id, existing.id));
        await tx.update(profiles).set({ ...profile, updatedAt: new Date() }).where(eq(profiles.userId, existing.id));
      } else {
        const [user] = await tx
          .insert(users)
          .values({ email: dto.email, passwordHash })
          .returning({ id: users.id });
        await tx.insert(profiles).values({ userId: user.id, ...profile });
      }
      return this.otp.create(dto.email, 'verify', tx);
    });

    this.logger.log(`sign-up ${dto.email} (${university.slug})`);
    // After the commit: a slow or failing email never rolls back the account (D-023).
    const emailSent = await this.mail.sendOtp({
      to: dto.email,
      name: dto.name,
      code,
      purpose: 'verify',
      minutes: this.otp.ttlMinutes,
    });
    return { email: dto.email, university: university.name, emailSent };
  }

  /** Right code → email verified, first session starts (the user lands on onboarding). */
  async verifyEmail(dto: VerifyEmailDto, meta: Meta): Promise<{ tokens: SessionTokens; userId: string }> {
    const [user] = await this.db.select().from(users).where(eq(users.email, dto.email));
    if (!user || user.deletedAt) {
      // Same answer as an expired code: no account probing.
      throw new BadRequestException({ message: 'That code has expired. Ask for a new one.', code: 'otp_expired' });
    }
    if (user.emailVerifiedAt) {
      throw new ConflictException({ message: 'Your email is already verified. Please log in.', code: 'already_verified' });
    }
    await this.otp.consume(dto.email, 'verify', dto.code);

    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ emailVerifiedAt: new Date(), lastSeenAt: new Date() }).where(eq(users.id, user.id));
      // Verified email counts on the ring (contact group).
      const [p] = await tx.select().from(profiles).where(eq(profiles.userId, user.id));
      if (p) {
        const completion = profileCompletion({ ...p, emailVerified: true, photoPositions: [] }).total;
        await tx.update(profiles).set({ completion }).where(eq(profiles.userId, user.id));
      }
      await this.audit.log({ actorId: user.id, actorRole: user.role, action: 'auth.email_verified', ...meta }, tx);
    });
    this.logger.log(`email verified ${dto.email}`);
    return { tokens: await this.sessions.start(user), userId: user.id };
  }

  /** New verify code, only for an existing unverified account; silent otherwise (no probing). */
  async resendVerify(email: string): Promise<void> {
    const [row] = await this.db
      .select({ verified: users.emailVerifiedAt, deleted: users.deletedAt, name: profiles.name })
      .from(users)
      .innerJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.email, email));
    if (!row || row.verified || row.deleted) return;
    const code = await this.otp.create(email, 'verify');
    await this.mail.sendOtp({ to: email, name: row.name, code, purpose: 'verify', minutes: this.otp.ttlMinutes });
  }

  async login(dto: LoginDto, meta: Meta): Promise<{ tokens: SessionTokens; userId: string }> {
    const [user] = await this.db.select().from(users).where(eq(users.email, dto.email));
    dummyHash ??= hashPassword('not-a-real-password');
    const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash), dto.password);

    if (!user || !ok || user.deletedAt) {
      await this.audit.log({
        actorId: user?.id ?? null,
        action: 'auth.login_failed',
        data: { email: dto.email },
        ...meta,
      });
      throw new UnauthorizedException({ message: 'Wrong email or password.', code: 'bad_credentials' });
    }
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({ message: 'Please verify your email first.', code: 'email_unverified' });
    }
    if (isSuspended(user)) {
      await this.audit.log({ actorId: user.id, action: 'auth.login_suspended', ...meta });
      throw new ForbiddenException({
        message: `Your account is suspended${user.suspendReason ? `: ${user.suspendReason}` : ''}.`,
        code: 'suspended',
        until: user.suspendedUntil,
      });
    }

    await this.db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, user.id));
    await this.audit.log({ actorId: user.id, actorRole: user.role, action: 'auth.login', ...meta });
    return { tokens: await this.sessions.start(user), userId: user.id };
  }

  /** Always quiet: the answer is the same whether the email has an account or not. */
  async forgot(email: string): Promise<void> {
    const [row] = await this.db
      .select({ user: users, name: profiles.name })
      .from(users)
      .innerJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.email, email));
    if (!row || !row.user.emailVerifiedAt || row.user.deletedAt) {
      this.logger.log(`password reset asked for an unknown/unverified email`);
      return;
    }
    const code = await this.otp.create(email, 'reset');
    await this.mail.sendOtp({ to: email, name: row.name, code, purpose: 'reset', minutes: this.otp.ttlMinutes });
  }

  /** Right reset code → new password and every session of the user is ended. */
  async reset(dto: ResetDto, meta: Meta): Promise<void> {
    const [user] = await this.db.select().from(users).where(eq(users.email, dto.email));
    if (!user || !user.emailVerifiedAt || user.deletedAt) {
      throw new BadRequestException({ message: 'That code has expired. Ask for a new one.', code: 'otp_expired' });
    }
    await this.otp.consume(dto.email, 'reset', dto.code);
    const passwordHash = await hashPassword(dto.password);
    const families = await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, user.id));
      const revoked = await this.sessions.revokeAll(user.id, tx);
      await this.audit.log(
        { actorId: user.id, actorRole: user.role, action: 'auth.password_reset', data: { sessionsEnded: revoked.length }, ...meta },
        tx,
      );
      return revoked;
    });
    await this.sessions.denyAccess(families);
  }

  async logout(refresh: string | undefined, meta: Meta): Promise<void> {
    const fam = refresh ? await this.sessions.familyOf(refresh) : null;
    if (!fam) return;
    await this.sessions.revokeFamily(fam.familyId);
    await this.audit.log({
      actorId: fam.userId,
      action: 'auth.logout',
      targetType: 'session',
      targetId: fam.familyId,
      ...meta,
    });
  }

  async logoutEverywhere(userId: string, meta: Meta): Promise<number> {
    const families = await this.sessions.revokeAll(userId);
    await this.audit.log({ actorId: userId, action: 'auth.logout_all', data: { sessionsEnded: families.length }, ...meta });
    return families.length;
  }

  /** Who am I: what the web app needs to greet the user. */
  async me(userId: string) {
    const [row] = await this.db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        emailVerifiedAt: users.emailVerifiedAt,
        name: profiles.name,
        completion: profiles.completion,
        universitySlug: universities.slug,
        universityName: universities.name,
      })
      .from(users)
      .innerJoin(profiles, eq(profiles.userId, users.id))
      .leftJoin(universities, eq(universities.slug, profiles.universitySlug))
      .where(eq(users.id, userId));
    if (!row) throw new UnauthorizedException({ message: 'Please log in.', code: 'unauthenticated' });
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      name: row.name,
      completion: row.completion,
      university: row.universitySlug ? { slug: row.universitySlug, name: row.universityName } : null,
    };
  }
}
