import type { CookieOptions, Request, Response } from 'express';

// Session cookies (D-020). HttpOnly: page scripts (and any XSS) can't read them.
// Secure: only sent over HTTPS; browsers treat http://localhost as secure, so dev uses the same flags.
// SameSite=Lax: not sent on cross-site POSTs (first CSRF layer). No Domain: host-only.
//
// In production the names get prefixes the browser itself enforces:
//   __Host-   → must be Secure, Path=/, no Domain (can't be planted by a subdomain)
//   __Secure- → must be Secure. The refresh cookie can't be __Host- because its Path is /api/auth.
const isProd = () => process.env.NODE_ENV === 'production';

export const accessCookieName = () => (isProd() ? '__Host-oy_at' : 'oy_at');
export const refreshCookieName = () => (isProd() ? '__Secure-oy_rt' : 'oy_rt');

/** Only the refresh, logout and renew routes ever receive the refresh token. */
export const REFRESH_PATH = '/api/auth';

const base: CookieOptions = { httpOnly: true, secure: true, sameSite: 'lax' };

export function setSessionCookies(
  res: Response,
  tokens: { access: string; refresh: string },
  ttl: { accessSeconds: number; refreshDays: number },
): void {
  res.cookie(accessCookieName(), tokens.access, {
    ...base,
    path: '/',
    maxAge: ttl.accessSeconds * 1000,
  });
  res.cookie(refreshCookieName(), tokens.refresh, {
    ...base,
    path: REFRESH_PATH,
    maxAge: ttl.refreshDays * 86_400_000,
  });
}

export function clearSessionCookies(res: Response): void {
  res.clearCookie(accessCookieName(), { ...base, path: '/' });
  res.clearCookie(refreshCookieName(), { ...base, path: REFRESH_PATH });
}

export const readAccessCookie = (req: Request): string | undefined =>
  (req.cookies as Record<string, string> | undefined)?.[accessCookieName()];

export const readRefreshCookie = (req: Request): string | undefined =>
  (req.cookies as Record<string, string> | undefined)?.[refreshCookieName()];
