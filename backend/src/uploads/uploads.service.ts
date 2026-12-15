import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, Inject, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { RateLimitService } from '../common/rate-limit.service';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { pdfImports, photos, uploads } from '../db/schema';
import { ImportsService } from '../imports/imports.service';
import type { ConfirmUploadDto } from '../profiles/dto';
import { ProfilesService, purlKeys } from '../profiles/profiles.service';
import { QUEUE, type PhotoJob } from '../queues/queues';
import { CloudinaryService, MAX_PDF_BYTES, MAX_PHOTO_BYTES, PHOTO_FORMATS } from './cloudinary.service';
import { MAX_PHOTOS, PhotoIntakeService, photoJobId, photoLimit, type Upload } from './photo-intake.service';

export { MAX_PHOTOS } from './photo-intake.service';

/**
 * Signed private uploads (system_design.md §4.2). The file goes from the browser straight to
 * Cloudinary; the api only signs the request before and checks the result after.
 */
@Injectable()
export class UploadsService {
  private readonly logger = new Logger('Uploads');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly cloudinary: CloudinaryService,
    private readonly profiles: ProfilesService,
    private readonly limits: RateLimitService,
    private readonly imports: ImportsService,
    private readonly intake: PhotoIntakeService,
    @InjectQueue(QUEUE.photos) private readonly photoQueue: Queue<PhotoJob>,
  ) {}

  /** Step 1: a pending `uploads` row with a random public id, and the signed form fields. */
  async signPhoto(userId: string) {
    await this.limits.hit('upload-sign', userId, 20, 3600);
    const count = await this.db.$count(photos, eq(photos.userId, userId));
    if (count >= MAX_PHOTOS) throw photoLimit();

    // Random and unguessable; the folder keeps OnlyYou's files apart from FeePay's (D-004).
    const publicId = `${this.cloudinary.folder}/photos/${randomUUID()}`;
    const [row] = await this.db.insert(uploads).values({ userId, kind: 'photo', publicId }).returning({ id: uploads.id });
    this.logger.log(`photo upload signed ${userId} → ${publicId}`);
    return {
      uploadId: row.id,
      publicId,
      maxBytes: MAX_PHOTO_BYTES,
      formats: PHOTO_FORMATS,
      ...this.cloudinary.signPhotoUpload(publicId),
    };
  }

  /** Same as a photo, for a CV to read: PDF only, 10 per day (each one costs an OCR run). */
  async signPdf(userId: string) {
    await this.limits.hit('pdf-sign', userId, 10, 24 * 3600);
    const publicId = `${this.cloudinary.folder}/pdfs/${randomUUID()}`;
    const [row] = await this.db.insert(uploads).values({ userId, kind: 'pdf', publicId }).returning({ id: uploads.id });
    this.logger.log(`pdf upload signed ${userId} → ${publicId}`);
    return { uploadId: row.id, publicId, maxBytes: MAX_PDF_BYTES, formats: ['pdf'], ...this.cloudinary.signPdfUpload(publicId) };
  }

  /**
   * Step 3: the browser reports what Cloudinary answered. We check Cloudinary's signature on that
   * answer here; asking Cloudinary what it stored (size, format, private) and attaching the photo
   * runs as a `photos` job in the worker. A CV is checked here and goes to the OCR queue.
   */
  async confirm(userId: string, dto: ConfirmUploadDto) {
    const [upload] = await this.db
      .select()
      .from(uploads)
      .where(and(eq(uploads.publicId, dto.publicId), eq(uploads.userId, userId)));
    if (!upload || upload.status === 'deleted') throw new NotFoundException('That upload was not found. Please try again.');

    if (!this.cloudinary.verifyUploadResponse(dto.publicId, dto.version, dto.signature)) {
      this.logger.warn(`forged upload signature from ${userId} for ${dto.publicId}`);
      throw new BadRequestException({ message: 'That upload could not be verified.', code: 'bad_signature' });
    }
    return upload.kind === 'pdf' ? this.confirmPdf(userId, upload) : this.confirmPhoto(userId, upload);
  }

  /**
   * Queues the photo and answers at once with `processing`; the browser then polls
   * GET /uploads/:id/status. Several photos picked together are each confirmed and queued, and the
   * worker checks them in parallel. A retried confirm (slow network) returns the photo if it is
   * already in, and never queues it twice (one job id per upload).
   */
  private async confirmPhoto(userId: string, upload: Upload) {
    if (upload.status === 'ready') return { status: 'ready' as const, uploadId: upload.id, ...(await this.photoResult(userId, upload.id)) };

    // Cheap early answer when every slot is already taken (the job checks again under a lock).
    if ((await this.db.$count(photos, eq(photos.userId, userId))) >= MAX_PHOTOS) {
      await this.intake.reject(upload.id, upload.publicId, 'photo limit');
      throw photoLimit();
    }
    await this.intake.setStatus(upload.id, { status: 'processing' });
    try {
      await this.photoQueue.add('check', { uploadId: upload.id }, { jobId: photoJobId(upload.id) });
      this.logger.log(`photo queued ${userId}: upload ${upload.id} (${upload.publicId})`);
    } catch (err) {
      // Redis down: the queue can't take it, so check it here instead of failing the upload.
      this.logger.warn(`photo queue unavailable (${(err as Error).message}): checking upload ${upload.id} inline`);
      await this.intake.process(upload.id);
    }
    return { status: 'processing' as const, uploadId: upload.id };
  }

  /**
   * GET /uploads/:id/status, polled by the edit page after confirm:
   * processing → ready (with my photos) or failed (with the reason). `pending` means it was signed
   * but never confirmed. A job that went missing (Redis lost it) is queued again here.
   */
  async photoStatus(userId: string, uploadId: string) {
    const [upload] = await this.db
      .select()
      .from(uploads)
      .where(and(eq(uploads.id, uploadId), eq(uploads.userId, userId), eq(uploads.kind, 'photo')));
    if (!upload) throw new NotFoundException('That upload was not found.');
    if (upload.status === 'ready') return { status: 'ready' as const, uploadId, ...(await this.photoResult(userId, upload.id)) };

    const job = await this.intake.getStatus(uploadId);
    if (upload.status === 'deleted') {
      return job?.status === 'failed' ? { ...job, uploadId } : { status: 'failed' as const, uploadId, code: 'rejected', message: "That photo couldn't be added." };
    }
    if (!job) return { status: 'pending' as const, uploadId };
    if (job.status === 'failed') return { ...job, uploadId };

    const queued = await this.photoQueue.getJob(photoJobId(uploadId)).catch(() => undefined);
    if (!queued) {
      this.logger.warn(`photo job for upload ${uploadId} was missing: queued again`);
      await this.photoQueue.add('check', { uploadId }, { jobId: photoJobId(uploadId) }).catch((err: Error) => {
        this.logger.warn(`photo job for upload ${uploadId} not queued: ${err.message}`);
      });
    }
    return { status: 'processing' as const, uploadId };
  }

  /**
   * A CV: mark it ready, create the `pdf_imports` row, and queue the OCR job. The job id is
   * `pdf-<import id>`, so a retried confirm or the reconciler can never queue the same PDF twice.
   */
  private async confirmPdf(userId: string, upload: Upload) {
    if (upload.status === 'ready') {
      const [existing] = await this.db.select().from(pdfImports).where(eq(pdfImports.uploadId, upload.id));
      if (existing) return this.imports.view(userId, existing.id);
    }
    // A renamed png/docx is stored with its real format by Cloudinary, so it fails here.
    const stored = await this.intake.checkStored(upload, ['pdf'], MAX_PDF_BYTES, 'PDF');
    const importId = await this.db.transaction(async (tx) => {
      await tx
        .update(uploads)
        .set({ status: 'ready', bytes: stored.bytes, format: stored.format, confirmedAt: new Date() })
        .where(eq(uploads.id, upload.id));
      const [row] = await tx.insert(pdfImports).values({ userId, uploadId: upload.id }).returning({ id: pdfImports.id });
      return row.id;
    });
    // After the commit, so the worker always finds the row it is told about.
    await this.imports.enqueue(importId);
    this.logger.log(`pdf ready ${userId}: ${upload.publicId} (${stored.bytes} bytes, ${stored.pages ?? '?'} pages) → import ${importId}`);
    return this.imports.view(userId, importId);
  }

  /** The face from my CV becomes a photo. 404 if the import found none; repeat calls return it. */
  async photoFromImport(userId: string, importId: string) {
    const photo = await this.imports.suggestedPhoto(userId, importId);
    const [upload] = photo
      ? await this.db.select().from(uploads).where(and(eq(uploads.id, photo.uploadId), eq(uploads.userId, userId)))
      : [];
    if (!upload || upload.status === 'deleted') throw new NotFoundException('No photo was found on that PDF.');
    if (upload.status !== 'ready') await this.intake.attachPhoto(userId, upload, { bytes: upload.bytes ?? 0, format: upload.format ?? 'jpg' });
    return this.photoResult(userId, upload.id);
  }

  /** New order: `ids` lists every photo of mine, first = profile photo. */
  async reorder(userId: string, ids: string[]) {
    await this.db.transaction(async (tx) => {
      await this.profiles.lock(tx, userId);
      const mine = await this.profiles.photosOf(userId, tx);
      const same = mine.length === ids.length && mine.every((p) => ids.includes(p.id));
      if (!same) throw new UnprocessableEntityException({ message: 'Send every photo id once, in the new order.', code: 'photo_order' });
      await this.rewritePositions(tx, userId, ids.map((id) => mine.find((p) => p.id === id)!));
      await this.profiles.recompute(tx, userId);
    });
    await this.profiles.invalidate(userId);
    this.logger.log(`photos reordered ${userId}`);
    return this.profiles.mine(userId);
  }

  /** Delete one photo; the ones after it move up (so the next one becomes the profile photo). */
  async remove(userId: string, photoId: string) {
    const publicId = await this.db.transaction(async (tx) => {
      await this.profiles.lock(tx, userId);
      const mine = await this.profiles.photosOf(userId, tx);
      const target = mine.find((p) => p.id === photoId);
      if (!target) throw new NotFoundException('Photo not found.');
      await tx.update(uploads).set({ status: 'deleted' }).where(eq(uploads.id, target.uploadId));
      await this.rewritePositions(tx, userId, mine.filter((p) => p.id !== photoId));
      await this.profiles.recompute(tx, userId);
      return target.publicId;
    });
    // After the commit: delete the file (its signed URLs die with it) and the cached URLs.
    await this.cloudinary.destroy(publicId);
    await this.profiles.invalidate(userId, ...purlKeys(publicId));
    this.logger.log(`photo deleted ${userId}: ${publicId}`);
    return this.profiles.mine(userId);
  }

  /**
   * Positions 0..n-1 in the given order. PostgreSQL checks a plain UNIQUE index row by row, so
   * swapping two positions with UPDATEs would collide midway; deleting and re-inserting the rows
   * (same ids) inside the transaction avoids that.
   */
  private async rewritePositions(
    tx: Parameters<Parameters<Db['transaction']>[0]>[0],
    userId: string,
    ordered: { id: string; uploadId: string; createdAt: Date }[],
  ) {
    await tx.delete(photos).where(eq(photos.userId, userId));
    if (ordered.length === 0) return;
    await tx.insert(photos).values(ordered.map((p, position) => ({ id: p.id, userId, uploadId: p.uploadId, position, createdAt: p.createdAt })));
  }

  private async photoResult(userId: string, uploadId: string) {
    const me = await this.profiles.mine(userId);
    const [row] = await this.db.select({ id: photos.id }).from(photos).where(eq(photos.uploadId, uploadId));
    return { photo: me.photos.find((p) => p.id === row?.id) ?? null, photos: me.photos, completion: me.completion };
  }
}
