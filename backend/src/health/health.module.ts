import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Module,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { Public } from '../auth/guards';
import { RedisService } from '../redis/redis.module';

type Check = 'up' | 'down';
export type Health = {
  status: 'ok' | 'error';
  db: Check;
  pgvector: Check;
  redis: Check;
  cloudinary: Check;
};

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);
  // Cloudinary's ping counts against its Admin API limit (500/hour), so its answer is kept 60 s.
  private cloudinaryCache: { at: number; value: Check } | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly redis: RedisService,
    config: ConfigService,
  ) {
    cloudinary.config({
      cloud_name: config.getOrThrow('CLOUDINARY_CLOUD_NAME'),
      api_key: config.getOrThrow('CLOUDINARY_API_KEY'),
      api_secret: config.getOrThrow('CLOUDINARY_API_SECRET'),
      secure: true,
    });
  }

  async check(): Promise<Health> {
    const [db, pgvector, redis, cdn] = await Promise.all([
      this.checkDb(),
      this.checkPgvector(),
      this.redis.ping().then((ok): Check => (ok ? 'up' : 'down')),
      this.checkCloudinary(),
    ]);
    const status = [db, pgvector, redis, cdn].every((c) => c === 'up') ? 'ok' : 'error';
    this.logger.log(`health: db=${db} pgvector=${pgvector} redis=${redis} cloudinary=${cdn}`);
    return { status, db, pgvector, redis, cloudinary: cdn };
  }

  private async checkDb(): Promise<Check> {
    try {
      await this.db.execute(sql`select 1`);
      return 'up';
    } catch (err) {
      this.logger.warn(`PostgreSQL: ${(err as Error).message}`);
      return 'down';
    }
  }

  private async checkPgvector(): Promise<Check> {
    try {
      const res = await this.db.execute(
        sql`select 1 from pg_extension where extname = 'vector'`,
      );
      return res.rowCount === 1 ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }

  private async checkCloudinary(): Promise<Check> {
    if (this.cloudinaryCache && Date.now() - this.cloudinaryCache.at < 60_000) {
      return this.cloudinaryCache.value;
    }
    let value: Check = 'down';
    try {
      const res = (await cloudinary.api.ping()) as { status?: string };
      value = res.status === 'ok' ? 'up' : 'down';
    } catch (err) {
      this.logger.warn(`Cloudinary: ${(err as { message?: string }).message ?? err}`);
    }
    this.cloudinaryCache = { at: Date.now(), value };
    return value;
  }
}

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** 200 when every dependency answers, 503 otherwise. No login needed. */
  @Public()
  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<Health> {
    const result = await this.health.check();
    res.status(result.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return result;
  }
}

@Module({ controllers: [HealthController], providers: [HealthService] })
export class HealthModule {}
