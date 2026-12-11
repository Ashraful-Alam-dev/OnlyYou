import { SignJWT } from 'jose';
import { newOtpCode, otpHash, sameHash, sha256, signAccessToken, verifyAccessToken } from './tokens';

const SECRET = 'x'.repeat(48);

describe('tokens', () => {
  it('access token round-trips its claims', async () => {
    const t = await signAccessToken(SECRET, { sub: 'u1', role: 'admin', sid: 'f1' }, 60);
    expect(await verifyAccessToken(SECRET, t)).toEqual({ sub: 'u1', role: 'admin', sid: 'f1' });
  });

  it('refuses a wrong secret, a tampered token and an expired token', async () => {
    const t = await signAccessToken(SECRET, { sub: 'u1', role: 'user', sid: 'f1' }, 60);
    expect(await verifyAccessToken('y'.repeat(48), t)).toBeNull();
    const [h, p, s] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), role: 'admin' })).toString('base64url');
    expect(await verifyAccessToken(SECRET, `${h}.${forged}.${s}`)).toBeNull();
    const expired = await new SignJWT({ role: 'user', sid: 'f1' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u1')
      .setIssuer('onlyyou')
      .setExpirationTime(Math.floor(Date.now() / 1000) - 10)
      .sign(new TextEncoder().encode(SECRET));
    expect(await verifyAccessToken(SECRET, expired)).toBeNull();
  });

  it('refuses an unsigned ("alg: none") token', async () => {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const none = `${enc({ alg: 'none' })}.${enc({ sub: 'u1', role: 'admin', sid: 'f', iss: 'onlyyou' })}.`;
    expect(await verifyAccessToken(SECRET, none)).toBeNull();
  });

  it('OTP codes are 6 digits and the hash depends on secret, purpose and email', () => {
    for (let i = 0; i < 200; i++) expect(newOtpCode()).toMatch(/^\d{6}$/);
    const h = otpHash(SECRET, 'verify', 'a@du.ac.bd', '123456');
    expect(sameHash(h, otpHash(SECRET, 'verify', 'A@DU.AC.BD', '123456'))).toBe(true);
    expect(sameHash(h, otpHash(SECRET, 'reset', 'a@du.ac.bd', '123456'))).toBe(false);
    expect(sameHash(h, otpHash('z'.repeat(48), 'verify', 'a@du.ac.bd', '123456'))).toBe(false);
    expect(sameHash(h, sha256('123456'))).toBe(false);
  });
});
