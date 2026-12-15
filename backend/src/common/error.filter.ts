import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuditService } from '../audit/audit.service';
import { TooManyRequestsException } from './rate-limit.service';

/** Failures worth an audit row: server errors, refusals and rate limits (D-031). */
const AUDITED = (status: number) => status >= 500 || status === 403 || status === 429;
/** The same failure (status, route, user or IP) is written at most once a minute per process. */
const AUDIT_EVERY_MS = 60_000;

// PostgreSQL or Redis can't be reached. Not a bug, so we answer 503 "try again".
const UNAVAILABLE = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  '57P01', // admin shutdown
  '53300', // too many connections
]);

const GENERIC = 'Oops, Cupid tripped over a cable. Please try again.';
const BUSY = 'OnlyYou is a little busy right now. Please try again in a moment.';

function codeOf(err: unknown): string | undefined {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (typeof e.code === 'string') return e.code;
  }
  return undefined;
}

/** People only get a plain sentence, never stack traces, SQL or library text. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');
  private readonly lastAudit = new Map<string, number>();

  /** Without `audit` (unit tests, the worker) failures are only logged. */
  constructor(private readonly audit?: AuditService) {}

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    const { status, body } = this.toResponse(err, req);
    if (err instanceof TooManyRequestsException) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    if (res.headersSent) return; // a handler already answered; never write twice
    res.status(status).json(body);
    this.auditFailure(req, status, body);
  }

  /** Best effort, after the answer is sent: an audit failure never changes the response. */
  private auditFailure(req: Request, status: number, body: Record<string, unknown>) {
    if (!this.audit || !AUDITED(status)) return;
    // The route pattern (/api/users/:id), not the URL, so ids don't make every row unique.
    const route = (req.route as { path?: string } | undefined)?.path;
    const path = route ? `${req.baseUrl}${route}` : req.path;
    const auth = (req as Request & { auth?: { sub?: string; role?: string } }).auth;
    const key = `${status} ${req.method} ${path} ${auth?.sub ?? req.ip}`;
    const now = Date.now();
    if (now - (this.lastAudit.get(key) ?? 0) < AUDIT_EVERY_MS) return;
    if (this.lastAudit.size > 5000) this.lastAudit.clear();
    this.lastAudit.set(key, now);
    void this.audit
      .log({
        actorId: auth?.sub ?? null,
        actorRole: auth?.role ?? null,
        action: 'api.request_failed',
        targetType: 'route',
        targetId: `${req.method} ${path}`,
        data: { status, code: typeof body.code === 'string' ? body.code : undefined, message: body.message },
        ip: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
      })
      .catch((e: Error) => this.logger.warn(`audit of a failed request skipped: ${e.message}`));
  }

  private toResponse(err: unknown, req: Request): { status: number; body: Record<string, unknown> } {
    if (err instanceof HttpException) {
      const status = err.getStatus();
      const raw = err.getResponse() as string | { message?: string | string[] };
      const message = typeof raw === 'string' ? raw : raw.message;
      if (status >= 500) this.logger.error(`${req.method} ${req.url}: ${err.message}`, err.stack);
      if (Array.isArray(message)) {
        return {
          status,
          body: {
            statusCode: status,
            message: `Some details are missing or not valid: ${message[0]}.`,
            fields: message,
          },
        };
      }
      // Extra fields (code, retryAfter, domain) let the web app react, e.g. show the request form.
      const extra = typeof raw === 'object' ? raw : {};
      return { status, body: { ...extra, statusCode: status, message: message ?? err.message } };
    }

    const code = codeOf(err);
    if (code && UNAVAILABLE.has(code)) {
      this.logger.warn(`${req.method} ${req.url}: dependency down (${code})`);
      return { status: 503, body: { statusCode: 503, message: BUSY } };
    }

    this.logger.error(`${req.method} ${req.url}: ${(err as Error)?.message}`, (err as Error)?.stack);
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { statusCode: 500, message: GENERIC },
    };
  }
}

/** A stray rejected promise (e.g. a Redis reconnect error) is logged instead of killing the process. */
export function keepAliveOnStrayErrors(processName: string): void {
  const logger = new Logger(processName);
  process.on('unhandledRejection', (reason) =>
    logger.error(`Unhandled rejection: ${(reason as Error)?.message ?? reason}`),
  );
}
