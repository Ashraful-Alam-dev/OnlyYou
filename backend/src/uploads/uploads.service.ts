import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { RateLimitService } from '../common/rate-limit';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { pdfImports, photos, uploads } from '../db/schema';
import { ImportsService } from '../imports/imports.service';
import type { ConfirmUploadDto } from '../profiles/dto';
import { ProfilesService, purlKeys } from '../profiles/profiles.service';
import { CloudinaryService, MAX_PDF_BYTES, MAX_PHOTO_BYTES, PHOTO_FORMATS, StoredImage } from './cloudinary.service';

type Upload = typeof uploads.$inferSelect;

/** 1 profile photo + 4 extra (spec §2). */
export const MAX_PHOTOS = 5;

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
   * answer, then ask Cloudinary itself what it stored (size, format, private) before using it.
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

  private async confirmPhoto(userId: string, upload: Upload) {
    // A retried confirm (slow network) returns the same photo instead of failing.
    if (upload.status === 'ready') return this.photoResult(userId, upload.id);

    const stored = await this.checkStored(upload, PHOTO_FORMATS, MAX_PHOTO_BYTES, 'photo');
    await this.attachPhoto(userId, upload, stored);
    this.logger.log(`photo ready ${userId}: ${upload.publicId} (${stored.bytes} bytes ${stored.format})`);
    return this.photoResult(userId, upload.id);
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
    const stored = await this.checkStored(upload, ['pdf'], MAX_PDF_BYTES, 'PDF');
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

  /** What Cloudinary really stored must be private, an allowed format and small enough. */
  private async checkStored(upload: Upload, formats: readonly string[], maxBytes: number, what: string): Promise<StoredImage> {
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
   * Turns a stored private image into one of my photos, at the lowest free position. Used by
   * confirm and by "use the face from my CV".
   */
  async attachPhoto(userId: string, upload: Upload, stored: Pick<StoredImage, 'bytes' | 'format'>) {
    try {
      await this.db.transaction(async (tx) => {
        // The row lock makes two parallel confirms of one user take turns, so they can't both
        // see 4 photos and both add a 5th and 6th.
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

  /** The face from my CV becomes a photo. 404 if the import found none; repeat calls return it. */
  async photoFromImport(userId: string, importId: string) {
    const photo = await this.imports.suggestedPhoto(userId, importId);
    const [upload] = photo
      ? await this.db.select().from(uploads).where(and(eq(uploads.id, photo.uploadId), eq(uploads.userId, userId)))
      : [];
    if (!upload || upload.status === 'deleted') throw new NotFoundException('No photo was found on that PDF.');
    if (upload.status !== 'ready') await this.attachPhoto(userId, upload, { bytes: upload.bytes ?? 0, format: upload.format ?? 'jpg' });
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

  /** A bad upload: mark it deleted and remove the file from Cloudinary. */
  async reject(uploadId: string, publicId: string, why: string) {
    this.logger.warn(`upload rejected ${publicId}: ${why}`);
    await this.db.update(uploads).set({ status: 'deleted' }).where(eq(uploads.id, uploadId));
    await this.cloudinary.destroy(publicId);
  }

  private async photoResult(userId: string, uploadId: string) {
    const me = await this.profiles.mine(userId);
    const [row] = await this.db.select({ id: photos.id }).from(photos).where(eq(photos.uploadId, uploadId));
    return { photo: me.photos.find((p) => p.id === row?.id) ?? null, photos: me.photos, completion: me.completion };
  }
}

const photoLimit = () =>
  new ConflictException({ message: 'You already have 5 photos. Delete one to add another.', code: 'photo_limit' });

