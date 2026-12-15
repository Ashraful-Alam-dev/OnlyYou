import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { ConnectionOptions, DefaultJobOptions } from 'bullmq';
import type { OtpMail } from '../mail/mail.service';

/**
 * BullMQ queues (system_design.md §2). The api only adds jobs; the worker runs them (D-002).
 * More queues (notifications, scheduled) arrive with the features that use them.
 */
export const QUEUE = { mail: 'mail', ocr: 'ocr', embeddings: 'embeddings', photos: 'photos' } as const;

export type MailJob = OtpMail;
export type OcrJob = { importId: string };
export type EmbedJob = { userId: string };
export type PhotoJob = { uploadId: string };

/**
 * Shared settings: the same Redis as the cache, keys under "<REDIS_PREFIX>:" so FeePay and the
 * test run never see our jobs (D-003). BullMQ needs `maxRetriesPerRequest: null` for its
 * blocking connections, so it gets its own connections instead of the cache client.
 */
export const queueRoot = BullModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    connection: redisOptions(config.getOrThrow<string>('REDIS_URL')),
    prefix: config.getOrThrow<string>('REDIS_PREFIX'),
  }),
});

const DEFAULTS: Record<keyof typeof QUEUE, DefaultJobOptions> = {
  // Brevo can be down for a minute: 5 tries over ~2.5 min. The job holds an OTP, so finished
  // jobs are deleted at once and failed ones after a day.
  mail: { attempts: 5, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: true, removeOnFail: { age: 24 * 3600 } },
  // pdf_imports in PostgreSQL holds the status and the error, so Redis keeps nothing. That also
  // frees the job id `pdf-<id>`, so the reconciler can add it again.
  ocr: { attempts: 3, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: true, removeOnFail: true },
  // The model may still be downloading on a fresh worker: 3 tries. profile_embeddings is the
  // record (the reconciler re-queues stale rows), so Redis keeps nothing.
  embeddings: { attempts: 3, backoff: { type: 'exponential', delay: 15_000 }, removeOnComplete: true, removeOnFail: true },
  // A photo the browser already put on Cloudinary: check it and attach it. Retries only cover
  // Cloudinary or the database being briefly down; a bad file fails at once. `uploads` and the
  // short-lived status key hold the result, so Redis keeps no finished jobs.
  photos: { attempts: 3, backoff: { type: 'exponential', delay: 3000 }, removeOnComplete: true, removeOnFail: true },
};

export const registerQueues = (...names: (keyof typeof QUEUE)[]) =>
  BullModule.registerQueue(...names.map((name) => ({ name: QUEUE[name], defaultJobOptions: DEFAULTS[name] })));

/** redis[s]://user:pass@host:port/db → ioredis options. */
export function redisOptions(url: string): ConnectionOptions {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : undefined,
    tls: u.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}
