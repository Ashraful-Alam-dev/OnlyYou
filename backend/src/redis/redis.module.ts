import {
  Global,
  Injectable,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { closeRedis } from './close';

/**
 * One Redis connection per process for cache, rate limits, counters and presence.
 * Every key gets "<REDIS_PREFIX>:" in front, because this Redis is shared with FeePay (D-003).
 * BullMQ and the Socket.IO adapter open their own connections later (C3, C4).
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  private readonly logger = new Logger('Redis');
  readonly client: Redis;
  readonly prefix: string;

  constructor(config: ConfigService) {
    this.prefix = config.getOrThrow<string>('REDIS_PREFIX');
    this.client = new Redis(config.getOrThrow<string>('REDIS_URL'), {
      keyPrefix: `${this.prefix}:`,
      lazyConnect: true,
      // Fail fast: a request should answer "busy" instead of hanging while Redis is down.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 5000,
      // TCP keep-alive: an idle connection isn't silently dropped by a NAT / the provider, which
      // would make the next commands fail ("Stream isn't writeable") until ioredis reconnects.
      keepAlive: 10_000,
    });
    this.client.on('error', (err) => this.logger.warn(err.message));
  }

  /**
   * Connects on first use and waits while a connect or reconnect is under way, so requests that
   * arrive together right after boot (or during a reconnect) all get a ready client instead of
   * "Stream isn't writeable" (the offline queue is off). Gives up after 5 s: Redis is down.
   */
  async ready(): Promise<Redis> {
    const c = this.client;
    if (c.status === 'ready') return c;
    if (c.status === 'wait' || c.status === 'end') {
      this.connecting ??= c.connect().finally(() => {
        this.connecting = null;
      });
      await this.connecting;
      return c;
    }
    // connecting / connect / reconnecting: wait for "ready" or give up.
    await new Promise<void>((resolve, reject) => {
      const done = (err?: Error) => {
        clearTimeout(timer);
        c.off('ready', onReady);
        c.off('end', onEnd);
        if (err) reject(err);
        else resolve();
      };
      const onReady = () => done();
      const onEnd = () => done(new Error('Redis connection ended'));
      const timer = setTimeout(() => done(new Error('Redis not ready within 5 s')), 5000);
      c.once('ready', onReady);
      c.once('end', onEnd);
    });
    return c;
  }
  private connecting: Promise<void> | null = null;

  /**
   * Cache-aside: return the cached JSON, or run `load`, store it for `ttlSeconds` and return it.
   * If Redis is down the value is loaded from the source of truth (PostgreSQL) instead.
   */
  async getOrSet<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    try {
      const redis = await this.ready();
      const hit = await redis.get(`c:${key}`);
      if (hit !== null) {
        this.logger.debug(`cache hit ${key}`);
        return JSON.parse(hit) as T;
      }
    } catch (err) {
      this.logger.warn(`cache read skipped for ${key}: ${(err as Error).message}`);
      return load();
    }
    const value = await load();
    try {
      await this.client.set(`c:${key}`, JSON.stringify(value), 'EX', ttlSeconds);
    } catch {
      /* a failed cache write only costs a slower next read */
    }
    return value;
  }

  /** Delete cache entries after the database change has committed. */
  async invalidate(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      const redis = await this.ready();
      await redis.del(...keys.map((k) => `c:${k}`));
    } catch (err) {
      this.logger.warn(`cache delete failed: ${(err as Error).message}`);
    }
  }

  async ping(): Promise<boolean> {
    try {
      return (await (await this.ready()).ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async onApplicationShutdown() {
    await closeRedis(this.client);
  }
}

@Global()
@Module({ providers: [RedisService], exports: [RedisService] })
export class RedisModule {}
