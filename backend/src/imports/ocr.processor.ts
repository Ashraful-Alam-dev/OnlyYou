import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { Job, Queue } from 'bullmq';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { createWorker, type Worker as Tesseract } from 'tesseract.js';
import { extractText, getDocumentProxy } from 'unpdf';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { pdfImports, uploads } from '../db/schema';
import { QUEUE, registerQueues, type OcrJob } from '../queues/queues';
import { CloudinaryService } from '../uploads/cloudinary.service';
import { extractFields } from './extract-fields';
import { ocrJobId, type ImportSuggestions } from './imports.service';

/** Less text than this in the PDF's text layer means a scan: read the pages with OCR instead. */
const MIN_TEXT = 50;

/**
 * Worker side of PDF autofill (system_design.md §4.3): read the CV's text (text layer, or OCR of
 * the first pages rendered by Cloudinary), turn it into suggestions, and look for a face on page 1.
 * Nothing is applied to the profile here: the user reviews every suggestion first.
 */
@Processor(QUEUE.ocr, { concurrency: 1 })
export class OcrProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger('Ocr');
  private tesseract?: Promise<Tesseract>;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly cloudinary: CloudinaryService,
    private readonly config: ConfigService,
  ) {
    super();
  }

  async process(job: Job<OcrJob>): Promise<void> {
    const { importId } = job.data;
    const [row] = await this.db
      .select({ imp: pdfImports, publicId: uploads.publicId })
      .from(pdfImports)
      .innerJoin(uploads, eq(uploads.id, pdfImports.uploadId))
      .where(eq(pdfImports.id, importId));
    // Deleted meanwhile, or a duplicate run of a finished import: nothing to do.
    if (!row || row.imp.status === 'done') return;

    await this.db
      .update(pdfImports)
      .set({ status: 'running', attempts: sql`${pdfImports.attempts} + 1`, error: null })
      .where(eq(pdfImports.id, importId));

    const started = Date.now();
    const pdf = await this.download(this.cloudinary.pdfUrl(row.publicId));
    const doc = await getDocumentProxy(pdf);
    // A CV's useful part is at the start: at most OCR_MAX_PAGES (3) pages, text layer or scan.
    const pagesRead = Math.min(doc.numPages, this.config.getOrThrow<number>('OCR_MAX_PAGES'));
    const { text: pages } = await extractText(doc, { mergePages: false });
    const layer = pages.slice(0, pagesRead).join('\n\n');

    let text = layer;
    let method: 'text' | 'ocr' = 'text';
    if (layer.replace(/\s/g, '').length < MIN_TEXT) {
      method = 'ocr';
      text = await this.ocrPages(row.publicId, pagesRead);
    }

    const fields = extractFields(text);
    const photo = await this.findFace(row.imp.userId, row.publicId);
    const suggestions: ImportSuggestions = { fields, pagesRead, ...(photo && { photo }) };

    await this.db
      .update(pdfImports)
      .set({ status: 'done', method, suggestions, finishedAt: new Date() })
      .where(eq(pdfImports.id, importId));
    await this.dropPdf(row.imp.uploadId, row.publicId);
    // Field names only: the values are personal data and stay out of the logs.
    this.logger.log(
      `import ${importId} done by ${method} in ${Date.now() - started} ms: ${Object.keys(fields).join(', ') || 'no fields'}${photo ? ', face' : ''}`,
    );
  }

  /** The last try failed: say so, so the page stops waiting. Earlier failures are retried. */
  @OnWorkerEvent('failed')
  async onFailed(job: Job<OcrJob> | undefined, err: Error) {
    if (!job) return;
    this.logger.warn(`import ${job.data.importId} try ${job.attemptsMade} failed: ${err.message}`);
    if (job.attemptsMade < (job.opts.attempts ?? 1)) {
      await this.db.update(pdfImports).set({ status: 'queued' }).where(eq(pdfImports.id, job.data.importId));
      return;
    }
    const [row] = await this.db
      .update(pdfImports)
      .set({ status: 'failed', error: 'We could not read that PDF.', finishedAt: new Date() })
      .where(eq(pdfImports.id, job.data.importId))
      .returning({ uploadId: pdfImports.uploadId });
    const [up] = row ? await this.db.select({ publicId: uploads.publicId }).from(uploads).where(eq(uploads.id, row.uploadId)) : [];
    if (up) await this.dropPdf(row.uploadId, up.publicId);
  }

  /**
   * The CV is only needed while it is read: once the suggestions are saved (or the last try
   * failed) the file is deleted from Cloudinary, so a CV full of personal data isn't kept (D-026).
   */
  private async dropPdf(uploadId: string, publicId: string) {
    await this.cloudinary.destroy(publicId);
    await this.db.update(uploads).set({ status: 'deleted' }).where(eq(uploads.id, uploadId));
  }

  private async ocrPages(publicId: string, pages: number): Promise<string> {
    const tesseract = await this.engine();
    const out: string[] = [];
    for (let page = 1; page <= pages; page++) {
      const png = await this.download(this.cloudinary.pdfPageUrl(publicId, page));
      const { data } = await tesseract.recognize(Buffer.from(png));
      out.push(data.text);
    }
    return out.join('\n\n');
  }

  /**
   * Cloudinary copies a face crop of page 1 into a new private image and detects faces on it.
   * With a face, it becomes a pending `photo` upload the user may accept; without, it is deleted.
   */
  private async findFace(userId: string, pdfPublicId: string): Promise<ImportSuggestions['photo']> {
    const publicId = `${this.cloudinary.folder}/photos/${randomUUID()}`;
    try {
      const copy = await this.cloudinary.copyFromUrl(this.cloudinary.pdfFaceUrl(pdfPublicId), publicId);
      if (!copy.faces.length) {
        await this.cloudinary.destroy(publicId);
        return undefined;
      }
      const [up] = await this.db
        .insert(uploads)
        .values({ userId, kind: 'photo', publicId, bytes: copy.bytes, format: copy.format })
        .returning({ id: uploads.id });
      return { uploadId: up.id, publicId };
    } catch (err) {
      // A photo is a bonus: the text suggestions still count.
      this.logger.warn(`face search failed: ${(err as Error).message}`);
      await this.cloudinary.destroy(publicId);
      return undefined;
    }
  }

  private async download(url: string): Promise<Uint8Array> {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Cloudinary answered ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** One Tesseract worker for the whole process, created on first use (language data ~20 MB). */
  private engine(): Promise<Tesseract> {
    this.tesseract ??= createWorker(this.config.getOrThrow<string>('OCR_LANGS').split('+'), undefined, {
      cachePath: `${this.config.getOrThrow<string>('MODEL_CACHE_DIR')}/tesseract`,
    });
    return this.tesseract;
  }

  async onModuleDestroy() {
    if (this.tesseract) await (await this.tesseract).terminate();
  }
}

/**
 * Safety net: an import whose job was lost (Redis restarted, the api crashed between the commit
 * and `queue.add`) is queued again. Same job id, so a job that still exists is not doubled.
 */
@Injectable()
export class OcrReconciler implements OnApplicationBootstrap {
  private readonly logger = new Logger('OcrReconciler');

  constructor(
    @Inject(DB) private readonly db: Db,
    @InjectQueue(QUEUE.ocr) private readonly queue: Queue<OcrJob>,
  ) {}

  /** Once at start-up (the worker may have been down), then every 5 minutes. */
  onApplicationBootstrap() {
    this.run().catch((err: Error) => this.logger.warn(`start-up reconcile failed: ${err.message}`));
  }

  @Cron('0 */5 * * * *', { name: 'ocr-reconcile', timeZone: 'Asia/Dhaka' })
  async run() {
    const stale = await this.db
      .select({ id: pdfImports.id, status: pdfImports.status })
      .from(pdfImports)
      .where(
        and(
          inArray(pdfImports.status, ['queued', 'running']),
          lt(pdfImports.createdAt, new Date(Date.now() - 5 * 60_000)),
        ),
      )
      .limit(50);
    for (const s of stale) {
      const job = await this.queue.getJob(ocrJobId(s.id));
      if (job && !(await job.isFailed())) continue; // still waiting or running
      if (job) await job.remove();
      // Three lost runs: give up instead of looping forever.
      const [row] = await this.db.select({ attempts: pdfImports.attempts }).from(pdfImports).where(eq(pdfImports.id, s.id));
      if (row && row.attempts >= 3) {
        await this.db
          .update(pdfImports)
          .set({ status: 'failed', error: 'We could not read that PDF.', finishedAt: new Date() })
          .where(eq(pdfImports.id, s.id));
        continue;
      }
      await this.queue.add('read', { importId: s.id }, { jobId: ocrJobId(s.id) });
      this.logger.warn(`import ${s.id} had no job (${s.status}): queued again`);
    }
  }
}

@Module({
  imports: [registerQueues('ocr')],
  providers: [OcrProcessor, OcrReconciler],
})
export class OcrWorkerModule {}
