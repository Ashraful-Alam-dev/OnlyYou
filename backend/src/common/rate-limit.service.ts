import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService, redisLog } from '../redis/redis.service';

/** 429 that also tells the client when to come back (the error filter sets `Retry-After`). */
export class TooManyRequestsException extends HttpException {
  constructor(
    readonly retryAfterSeconds: number,
    message = 'Easy there, Romeo. Too many tries. Please wait a bit and try again.',
  ) {
    super({ statusCode: 429, message, retryAfter: retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

// Sliding-window log: one sorted-set member per allowed hit, scored by time (ms).
// Old members fall out of the window, so the limit holds for ANY window-sized period,
// not just per clock-aligned bucket (a fixed window allows 2x the limit around the boundary).
// Runs as one Lua script, so two parallel requests can't both read "4" and both pass.
const SLIDING_WINDOW = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
if redis.call('ZCARD', key) < limit then
  redis.call('ZADD', key, now, ARGV[4])
  redis.call('PEXPIRE', key, window)
  return 0
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
return tonumber(oldest[2]) + window - now
`;

@Injectable()
export class RateLimitService {
  private readonly logger = new Logger('RateLimit');

  constructor(private readonly redis: RedisService) {}

  /**
   * Counts one hit for `name:key`; throws 429 when more than `limit` hits fall in the last
   * `windowSeconds`. Redis down → 503: security limits fail closed (system_design §9).
   */
  async hit(name: string, key: string, limit: number, windowSeconds: number): Promise<void> {
    let waitMs: number;
    try {
      const redis = await this.redis.ready();
      waitMs = (await redis.eval(
        SLIDING_WINDOW,
        1,
        `rl:${name}:${key}`,
        Date.now(),
        windowSeconds * 1000,
        limit,
        randomUUID(),
      )) as number;
      redisLog('EVAL', `rl:${name}:${key} limit=${limit}/${windowSeconds}s -> ${waitMs > 0 ? `blocked ${waitMs}ms` : 'allowed'}`);
    } catch (err) {
      this.logger.warn(`rate limit ${name} unavailable: ${(err as Error).message}`);
      throw new ServiceUnavailableException(
        'OnlyYou is a little busy right now. Please try again in a moment.',
      );
    }
    if (waitMs > 0) {
      this.logger.warn(`rate limit ${name} hit for ${key}`);
      throw new TooManyRequestsException(Math.max(1, Math.ceil(waitMs / 1000)));
    }
  }
}
