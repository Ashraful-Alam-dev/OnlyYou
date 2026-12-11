import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const logger = new Logger('Csrf');

/**
 * CSRF layers 2 and 3 (layer 1 is SameSite=Lax, D-020), for every state-changing request:
 * - `Origin`, when the browser sends one, must be our web app. Browsers always send it on
 *   cross-site POSTs, so a forged form or fetch from evil.com is refused here.
 * - a body must be JSON. An HTML form can only send form/text bodies; sending JSON cross-site
 *   needs a CORS preflight, which we never approve.
 * Requests without Origin (curl, server-to-server, the Next.js renew route) are not browsers
 * acting for a victim, so they pass.
 */
export function csrfGuard(webOrigin: string) {
  const allowed = new URL(webOrigin).origin;
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE.has(req.method)) return next();
    const origin = req.get('origin');
    if (origin && origin !== allowed) {
      logger.warn(`${req.method} ${req.originalUrl} refused: Origin ${origin}`);
      return res.status(403).json({ statusCode: 403, message: 'Requests from other sites are not allowed.' });
    }
    const type = req.get('content-type');
    const hasBody = Number(req.get('content-length') ?? 0) > 0 || req.get('transfer-encoding') !== undefined;
    if (hasBody && !type?.toLowerCase().startsWith('application/json')) {
      return res.status(415).json({ statusCode: 415, message: 'Please send JSON.' });
    }
    next();
  };
}

/** Production only: HTTPS for everything, and tell browsers to never try plain HTTP again. */
export function httpsOnly(req: Request, res: Response, next: NextFunction) {
  if (req.get('x-forwarded-proto') === 'http') {
    return res.redirect(308, `https://${req.get('host')}${req.originalUrl}`);
  }
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}
