import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { TooManyRequestsException } from './rate-limit';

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

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    const { status, body } = this.toResponse(err, req);
    if (err instanceof TooManyRequestsException) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    res.status(status).json(body);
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
