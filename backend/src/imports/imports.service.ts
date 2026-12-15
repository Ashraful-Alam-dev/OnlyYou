import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { pdfImports } from '../db/schema';
import { QUEUE, type OcrJob } from '../queues/queues';
import { CloudinaryService } from '../uploads/cloudinary.service';
import type { SuggestedFields } from './extract-fields';
import { jobLog } from '../common/job-log';

/** What the worker stores in `pdf_imports.suggestions`. */
export type ImportSuggestions = {
  fields: SuggestedFields;
  pagesRead: number;
  /** a face found on page 1, copied as a private image the user may accept as a photo */
  photo?: { uploadId: string; publicId: string };
};

export const ocrJobId = (importId: string) => `pdf-${importId}`;

/** The api side of PDF autofill: queue the job, show its progress and suggestions. */
@Injectable()
export class ImportsService {
  private readonly logger = new Logger('Imports');

  constructor(
    @Inject(DB) private readonly db: Db,
    @InjectQueue(QUEUE.ocr) private readonly queue: Queue<OcrJob>,
    private readonly cloudinary: CloudinaryService,
  ) {}

  /** Same job id for the same import: adding it twice is a no-op in BullMQ. */
  async enqueue(importId: string): Promise<void> {
    await this.queue.add('read', { importId }, { jobId: ocrJobId(importId) });
    this.logger.log(`ocr job queued for import ${importId}`);
    jobLog('ocr', `queued for import ${importId}`, 'queue');
  }

  async suggestedPhoto(userId: string, importId: string) {
    const [row] = await this.db
      .select({ s: pdfImports.suggestions })
      .from(pdfImports)
      .where(and(eq(pdfImports.id, importId), eq(pdfImports.userId, userId)));
    return (row?.s as ImportSuggestions | null)?.photo;
  }

  /** My import: status while the worker reads, then the suggestions. Nothing is applied here. */
  async view(userId: string, importId: string) {
    const [row] = await this.db
      .select()
      .from(pdfImports)
      .where(and(eq(pdfImports.id, importId), eq(pdfImports.userId, userId)));
    if (!row) throw new NotFoundException('That import was not found.');
    const s = row.suggestions as ImportSuggestions | null;
    return {
      id: row.id,
      status: row.status,
      method: row.method,
      error: row.error,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
      fields: s?.fields ?? {},
      pagesRead: s?.pagesRead ?? 0,
      photo: s?.photo
        ? { thumb: this.cloudinary.deliveryUrl(s.photo.publicId, 'thumb'), full: this.cloudinary.deliveryUrl(s.photo.publicId, 'full') }
        : null,
    };
  }
}
