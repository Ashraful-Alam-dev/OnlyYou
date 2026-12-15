import { ConflictException, HttpException, Inject, Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { photos, uploads } from '../db/schema';
import { ProfilesService } from '../profiles/profiles.service';
import { RedisService } from '../redis/redis.service';
import { CloudinaryService, MAX_PHOTO_BYTES, PHOTO_FORMATS, StoredImage } from './cloudinary.service';

export type Upload = typeof uploads.$inferSelect;

/** 1 profile photo + 4 extra (spec §2). */
export const MAX_PHOTOS = 5;

/** One job per upload: confirming the same upload twice never queues it twice. */
export const photoJobId = (uploadId: string) => `photo-${uploadId}`;

/** How a queued photo is doing, for the browser that polls it. */
export type PhotoJobStatus = { status: 'processing' } | { status: 'ready' } | { status: 'failed'; code: string; message: string };

/** The status only matters while the edit page waits for it. */
const STATUS_TTL = 60 * 60;
const statusKey = (uploadId: string) => `photo-job:${uploadId}`;

export const photoLimit = () =>
  new ConflictException({ message: 'You already have 5 photos. Delete one to add another.', code: 'photo_limit' });

/**
 * Turning a file the browser put on Cloudinary into one of my photos: check what Cloudinary really
 * stored, then attach it at the lowest free slot. The api uses it for CV PDFs and the CV face; the
 * worker runs it for every uploaded photo (the `photos` queue), so several photos picked at once
 * are checked in parallel while the page stays responsive.
 */
@Injectable()
export class PhotoIntakeService {
  private readonly logger = new Logger('PhotoIntake');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly cloudinary: CloudinaryService,
    private readonly profiles: ProfilesService,
    private readonly redis: RedisService,
  ) {}

  /** The worker's job: returns what happened (for the log and the tests). */
  async process(uploadId: string): Promise<'ready' | 'failed' | 'skipped'> {
    const [upload] = await this.db.select().from(uploads).where(eq(uploads.id, uploadId));
    if (!upload || upload.kind !== 'photo') {
      this.logger.warn(`upload ${uploadId} not found or not a photo: skipped`);
      return 'skipped';
    }
    // A retried job after the photo was added (or rejected): nothing left to do.
    if (upload.status === 'ready') {
      await this.setStatus(uploadId, { status: 'ready' });
      return 'ready';
    }
    if (upload.status === 'deleted') {
      this.logger.warn(`upload ${uploadId} was already deleted: skipped`);
      return 'skipped';
    }
    try {
      const stored = await this.checkStored(upload, PHOTO_FORMATS, MAX_PHOTO_BYTES, 'photo');
      await this.attachPhoto(upload.userId, upload, stored);
      await this.setStatus(uploadId, { status: 'ready' });
      this.logger.log(`photo ready ${upload.userId}: ${upload.publicId} (${stored.bytes} bytes ${stored.format})`);
      return 'ready';
    } catch (err) {
      // A bad file (too big, wrong format, no room left) won't get better on a retry: say why
      // and finish the job. Anything else (Cloudinary or the database down) is retried.
      if (err instanceof HttpException && err.getStatus() < 500) {
        const body = err.getResponse() as { message?: string; code?: string } | string;
        const failed = {
          status: 'failed' as const,
          code: typeof body === 'object' && body.code ? body.code : 'rejected',
          message: typeof body === 'object' && body.message ? body.message : err.message,
        };
        await this.setStatus(uploadId, failed);
        this.logger.warn(`photo refused ${upload.userId}: ${upload.publicId} (${failed.code})`);
        return 'failed';
      }
      throw err;
    }
  }

  /** What Cloudinary really stored must be private, an allowed format and small enough. */
  async checkStored(upload: Upload, formats: readonly string[], maxBytes: number, what: string): Promise<StoredImage> {
    const stored = await this.cloudinary.resource(upload.publicId);
    if (!stored) throw new UnprocessableEntityException({ message: `The ${what} did not arrive. Please upload it again.`, code: 'not_uploaded' });
    if (stored.type !== 'authenticated') {
      await this.reject(upload.id, upload.publicId, 'not private');
      throw new UnprocessableEntityException({ message: 'That upload is not private.', code: 'not_private' });
    }
    if (!formats.includes(stored.format)) {
      await this.reject(upload.id, upload.publicId, `format ${stored.format}`);
      const message = what === 'PDF' ? 'That file is not a real PDF.' : 'Photos must be JPG, PNG or WebP.';
      throw new UnprocessableEntityException({ message, code: 'bad_format' });
    }
    if (stored.bytes > maxBytes) {
      await this.reject(upload.id, upload.publicId, `${stored.bytes} bytes`);
      throw new UnprocessableEntityException({ message: `That ${what} is bigger than 5 MB.`, code: 'too_big' });
    }
    return stored;
  }

  /**
   * Turns a stored private image into one of my photos, at the lowest free position. Used by the
   * photo job and by "use the face from my CV".
   */
  async attachPhoto(userId: string, upload: Upload, stored: Pick<StoredImage, 'bytes' | 'format'>) {
    try {
      await this.db.transaction(async (tx) => {
        // The row lock makes parallel jobs of one user take turns, so they can't both see 4
        // photos and both add a 5th and 6th.
        await this.profiles.lock(tx, userId);
        const taken = new Set((await tx.select({ p: photos.position }).from(photos).where(eq(photos.userId, userId))).map((r) => r.p));
        if (taken.size >= MAX_PHOTOS) throw photoLimit();
        const position = [0, 1, 2, 3, 4].find((p) => !taken.has(p))!;
        await tx
          .update(uploads)
          .set({ status: 'ready', bytes: stored.bytes, format: stored.format, confirmedAt: new Date() })
          .where(eq(uploads.id, upload.id));
        await tx.insert(photos).values({ userId, uploadId: upload.id, position });
        await this.profiles.recompute(tx, userId);
      });
    } catch (err) {
      if (err instanceof ConflictException) await this.reject(upload.id, upload.publicId, 'photo limit');
      throw err;
    }
    await this.profiles.invalidate(userId);
  }

  /** A bad upload: mark it deleted and remove the file from Cloudinary. */
  async reject(uploadId: string, publicId: string, why: string) {
    this.logger.warn(`upload rejected ${publicId}: ${why}`);
    await this.db.update(uploads).set({ status: 'deleted' }).where(eq(uploads.id, uploadId));
    await this.cloudinary.destroy(publicId);
  }

  async setStatus(uploadId: string, status: PhotoJobStatus): Promise<void> {
    try {
      await (await this.redis.ready()).set(statusKey(uploadId), JSON.stringify(status), 'EX', STATUS_TTL);
    } catch (err) {
      // The `uploads` row still tells ready from deleted; only the reason is lost.
      this.logger.warn(`status of upload ${uploadId} not saved: ${(err as Error).message}`);
    }
  }

  async getStatus(uploadId: string): Promise<PhotoJobStatus | null> {
    try {
      const raw = await (await this.redis.ready()).get(statusKey(uploadId));
      return raw ? (JSON.parse(raw) as PhotoJobStatus) : null;
    } catch {
      return null;
    }
  }
}
