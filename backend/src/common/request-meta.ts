import type { Request } from 'express';

/** Client IP (Express resolves X-Forwarded-For only from the trusted loopback proxy) and agent. */
export function requestMeta(req: Request): { ip: string; userAgent: string | null } {
  return { ip: req.ip ?? 'unknown', userAgent: req.get('user-agent') ?? null };
}
