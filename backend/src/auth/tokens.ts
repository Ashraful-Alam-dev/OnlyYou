import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';

// Small, pure helpers for every secret the auth flow hands out (D-020).

export type Role = 'user' | 'admin';
/** What the access token says about its holder. `sid` = refresh-token family (one per login). */
export type AccessClaims = { sub: string; role: Role; sid: string };

/** 32 random bytes as base64url: the opaque refresh token the browser keeps. */
export const newRefreshToken = (): string => randomBytes(32).toString('base64url');

/** Only this goes in the database: a stolen table can't be replayed as cookies. */
export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** A 6-digit code, uniformly random (randomInt has no modulo bias). */
export const newOtpCode = (): string => randomInt(0, 1_000_000).toString().padStart(6, '0');

/**
 * OTP hash = HMAC(secret, purpose:email:code). A plain SHA-256 of a 6-digit code is reversed by
 * trying all 1,000,000 codes in a second; with a server-side secret a leaked table is useless.
 */
export function otpHash(secret: string, purpose: string, email: string, code: string): string {
  return createHmac('sha256', secret)
    .update(`otp:${purpose}:${email.toLowerCase()}:${code}`)
    .digest('hex');
}

/** Constant-time compare of two hex strings. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

const ISSUER = 'onlyyou';

export async function signAccessToken(
  secret: string,
  claims: AccessClaims,
  ttlSeconds: number,
): Promise<string> {
  return new SignJWT({ role: claims.role, sid: claims.sid })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(new TextEncoder().encode(secret));
}

/** The claims, or null for anything wrong: bad signature, expired, wrong algorithm, wrong shape. */
export async function verifyAccessToken(secret: string, token: string): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      issuer: ISSUER,
      algorithms: ['HS256'], // never accept "none" or a different algorithm
    });
    const { sub, role, sid } = payload as { sub?: unknown; role?: unknown; sid?: unknown };
    if (typeof sub !== 'string' || typeof sid !== 'string') return null;
    if (role !== 'user' && role !== 'admin') return null;
    return { sub, role, sid };
  } catch {
    return null;
  }
}
