import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { csrfGuard, httpsOnly } from './common/csrf';
import { AuditService } from './audit/audit.service';
import { ErrorFilter } from './common/error.filter';
import { RedisIoAdapter } from './realtime/redis-io.adapter';

// Everything main.ts sets on the app, kept here so tests boot the exact same app.
export function configureApp(app: INestApplication): void {
  // All routes live under /api. The web app proxies /api/* to us, so the
  // browser sees one origin and the cookies are first-party.
  app.setGlobalPrefix('api');
  // Production runs behind HTTPS only (D-020): redirect plain HTTP, send HSTS.
  if (process.env.NODE_ENV === 'production') app.use(httpsOnly);
  app.use(cookieParser());
  // Every POST/PATCH/PUT/DELETE: Origin must be the web app, bodies must be JSON (CSRF, D-020).
  app.use(csrfGuard(app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN')));
  // whitelist + forbidNonWhitelisted: unknown fields are an error. transform: query strings become numbers etc.
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  // Behind the Next.js proxy on the same machine: trust X-Forwarded-For from
  // loopback only, so rate limits count the real client IP.
  (app as NestExpressApplication).set('trust proxy', 'loopback');
  // Failed requests (5xx, 403, 429) also land in the audit log.
  app.useGlobalFilters(new ErrorFilter(app.get(AuditService)));
  // Chat sockets on the same port, fanned out across api instances through Redis.
  app.useWebSocketAdapter(new RedisIoAdapter(app));
  app.enableShutdownHooks(); // closes the DB pool and Redis on Ctrl+C / SIGTERM
}
