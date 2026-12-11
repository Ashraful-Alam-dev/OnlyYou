import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { emailOtps } from '../db/schema';
import { newOtpCode, otpHash, sameHash } from './tokens';

export type OtpPurpose = 'verify' | 'reset';
export const OTP_MAX_ATTEMPTS = 5;

type Executor = Pick<Db, 'insert'>;

/**
 * Email one-time codes: 6 digits, OTP_TTL_MINUTES, only an HMAC stored, 5 attempts.
 * Only the newest code of an (email, purpose) counts, so "Resend" kills the older ones.
 */
@Injectable()
export class OtpService {
  private readonly logger = new Logger('Otp');
  private readonly secret: string;
  readonly ttlMinutes: number;

  constructor(
    @Inject(DB) private readonly db: Db,
    config: ConfigService,
  ) {
    this.secret = config.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.ttlMinutes = config.getOrThrow<number>('OTP_TTL_MINUTES');
  }

  /** Stores the hash and returns the plain code (to email it once; never stored or logged). */
  async create(email: string, purpose: OtpPurpose, tx: Executor = this.db): Promise<string> {
    const code = newOtpCode();
    await tx.insert(emailOtps).values({
      email,
      purpose,
      codeHash: otpHash(this.secret, purpose, email, code),
      expiresAt: new Date(Date.now() + this.ttlMinutes * 60_000),
    });
    this.logger.log(`${purpose} code created for ${email}`);
    return code;
  }

  /**
   * Consumes the newest code if `code` is right. Every call spends one attempt FIRST
   * (an atomic UPDATE … WHERE attempts < 5), so parallel guesses can't exceed 5 in total.
   */
  async consume(email: string, purpose: OtpPurpose, code: string): Promise<void> {
    const [latest] = await this.db
      .select()
      .from(emailOtps)
      .where(and(eq(emailOtps.email, email), eq(emailOtps.purpose, purpose), isNull(emailOtps.consumedAt)))
      .orderBy(desc(emailOtps.createdAt))
      .limit(1);
    if (!latest || latest.expiresAt <= new Date()) {
      throw new BadRequestException({
        message: 'That code has expired. Ask for a new one.',
        code: 'otp_expired',
      });
    }

    const [spent] = await this.db
      .update(emailOtps)
      .set({ attempts: sql`${emailOtps.attempts} + 1` })
      .where(and(eq(emailOtps.id, latest.id), lt(emailOtps.attempts, OTP_MAX_ATTEMPTS)))
      .returning({ attempts: emailOtps.attempts });
    if (!spent) {
      throw new BadRequestException({
        message: 'Too many wrong tries. This code is dead; ask for a new one.',
        code: 'otp_dead',
      });
    }

    if (!sameHash(latest.codeHash, otpHash(this.secret, purpose, email, code))) {
      const attemptsLeft = OTP_MAX_ATTEMPTS - spent.attempts;
      this.logger.warn(`wrong ${purpose} code for ${email} (${attemptsLeft} left)`);
      throw new BadRequestException({
        message:
          attemptsLeft > 0
            ? `Wrong code. ${attemptsLeft} ${attemptsLeft === 1 ? 'try' : 'tries'} left.`
            : 'Wrong code, and that was the last try. Ask for a new one.',
        code: attemptsLeft > 0 ? 'otp_wrong' : 'otp_dead',
        attemptsLeft,
      });
    }

    const [used] = await this.db
      .update(emailOtps)
      .set({ consumedAt: new Date() })
      .where(and(eq(emailOtps.id, latest.id), isNull(emailOtps.consumedAt)))
      .returning({ id: emailOtps.id });
    if (!used) {
      // A parallel request with the same right code got there first.
      throw new BadRequestException({ message: 'That code was already used.', code: 'otp_expired' });
    }
  }
}
