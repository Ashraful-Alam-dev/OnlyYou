// PDF autofill: signed PDF upload → pdf_imports row + one ocr job → the worker reads the text
// layer → suggestions the owner (and only the owner) can see → the CV face becomes a photo
// only when asked. Cloudinary and the PDF download are faked; the PDF itself is real (pdf-lib).
import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getQueueToken } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';
import { dhakaToday } from '../src/common/dhaka-time';
import { pdfImports, photos, uploads } from '../src/db/schema';
import { OcrProcessor } from '../src/imports/ocr.processor';
import type { OcrJob } from '../src/queues/queues';
import { CloudinaryService, StoredImage } from '../src/uploads/cloudinary.service';
import { cookiesOf, FakeMail, bootApp, nextIp, resetDb, resetRedis, testDb } from './helpers';

const { db, pool } = testDb();
const mail = new FakeMail();
let app: INestApplication;
let cdn: CloudinaryService;
let queue: Queue<OcrJob>;
let worker: OcrProcessor;
const api = () => request(app.getHttpServer());

type Jar = { cookie: string; id: string };
let n = 0;
async function verifiedUser(): Promise<Jar> {
  const email = `cv${++n}@sust.edu`;
  const [y, m, d] = dhakaToday().split('-').map(Number);
  const dob = new Date(Date.UTC(y - 22, m - 1, d - 3)).toISOString().slice(0, 10);
  await api().post('/api/auth/signup').set('X-Forwarded-For', nextIp()).send({ name: `Cv ${n}`, email, dob, password: 'tong-cha-2026' }).expect(201);
  const res = await api().post('/api/auth/verify-email').set('X-Forwarded-For', nextIp()).send({ email, code: mail.lastCode(email) }).expect(200);
  return { cookie: `oy_at=${cookiesOf(res).oy_at}`, id: res.body.id };
}
const get = (u: Jar, path: string) => api().get(`/api${path}`).set('Cookie', u.cookie);
const post = (u: Jar, path: string, body?: object) => api().post(`/api${path}`).set('Cookie', u.cookie).send(body);
const sig = (publicId: string, version: string) =>
  createHash('sha1').update(`public_id=${publicId}&version=${version}${process.env.CLOUDINARY_API_SECRET}`).digest('hex');

/** sign kind=pdf, "upload" (Cloudinary says it stored `stored`), confirm. */
async function fakePdf(u: Jar, stored: Partial<StoredImage> = {}, expected = 200) {
  const signed = await post(u, '/uploads/sign', { kind: 'pdf' }).expect(201);
  expect(signed.body.publicId).toMatch(/\/pdfs\//);
  expect(signed.body.fields?.allowed_formats ?? signed.body.allowed_formats ?? 'pdf').toContain('pdf');
  jest.spyOn(cdn, 'resource').mockResolvedValueOnce({ bytes: 80_000, format: 'pdf', type: 'authenticated', pages: 1, ...stored });
  const v = '1765400000';
  return post(u, '/uploads/confirm', { publicId: signed.body.publicId, version: v, signature: sig(signed.body.publicId, v) }).expect(expected);
}

/** A one-page CV with a real text layer. */
async function cvPdf(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  lines.forEach((l, i) => page.drawText(l, { x: 50, y: 790 - i * 18, size: 11, font }));
  return doc.save();
}

/** Run the worker's job in-process, with the PDF download answered by `pdf`. */
async function runWorker(importId: string, pdf: Uint8Array, faces: number[][] = []) {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(pdf as BodyInit));
  jest.spyOn(cdn, 'copyFromUrl').mockResolvedValue({ bytes: 30_000, format: 'jpg', type: 'authenticated', faces });
  const destroy = jest.spyOn(cdn, 'destroy').mockResolvedValue(true);
  await worker.process({ data: { importId } } as Job<OcrJob>);
  return { destroy };
}

beforeAll(async () => {
  await resetDb(db);
  await resetRedis();
  app = await bootApp(mail);
  cdn = app.get(CloudinaryService);
  queue = app.get(getQueueToken('ocr'));
  worker = new OcrProcessor(db as never, cdn, app.get(ConfigService));
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await app.close();
  await pool.end();
});

const CV = [
  'NUSRAT JAHAN',
  'Mobile: 01812-345678   Email: nusrat@student.sust.edu',
  '',
  'Career Objective',
  'To work on climate data for Sylhet and teach kids to code.',
  '',
  '',
  'Education',
  'B.Sc. in Physics, Shahjalal University of Science and Technology',
  '',
  'Hobbies: badminton, poetry, tea gardens',
];

describe('PDF autofill', () => {
  it('confirm queues exactly one job; the worker fills suggestions only the owner can read', async () => {
    const u = await verifiedUser();
    const other = await verifiedUser();
    const res = await fakePdf(u);
    expect(res.body).toMatchObject({ status: 'queued', fields: {}, photo: null });
    const id = res.body.id as string;

    const job = await queue.getJob(`pdf-${id}`);
    expect(job?.data).toEqual({ importId: id });
    await queue.add('read', { importId: id }, { jobId: `pdf-${id}` }); // a second add is a no-op
    expect((await queue.getJobs(['waiting', 'delayed'])).filter((j) => j.data.importId === id)).toHaveLength(1);

    await runWorker(id, await cvPdf(CV));
    const done = await get(u, `/me/imports/${id}`).expect(200);
    expect(done.body).toMatchObject({
      status: 'done',
      method: 'text',
      pagesRead: 1,
      photo: null,
      fields: {
        name: 'Nusrat Jahan',
        phone: '01812345678',
        department: 'Physics',
        hobbies: ['badminton', 'poetry', 'tea gardens'],
        bio: 'To work on climate data for Sylhet and teach kids to code.',
      },
    });
    // Nothing was written to the profile: suggestions wait for review.
    expect((await get(u, '/me/profile').expect(200)).body.phone).toBeNull();
    await get(other, `/me/imports/${id}`).expect(404);
  });

  it('a retried confirm returns the same import, no second job', async () => {
    const u = await verifiedUser();
    const signed = await post(u, '/uploads/sign', { kind: 'pdf' }).expect(201);
    jest.spyOn(cdn, 'resource').mockResolvedValue({ bytes: 80_000, format: 'pdf', type: 'authenticated' });
    const body = { publicId: signed.body.publicId, version: '1', signature: sig(signed.body.publicId, '1') };
    const a = await post(u, '/uploads/confirm', body).expect(200);
    const b = await post(u, '/uploads/confirm', body).expect(200);
    expect(b.body.id).toBe(a.body.id);
    expect(await db.$count(pdfImports, eq(pdfImports.userId, u.id))).toBe(1);
  });

  it('a renamed image is not a PDF: 422 and the file is removed', async () => {
    const u = await verifiedUser();
    const destroy = jest.spyOn(cdn, 'destroy').mockResolvedValue(true);
    const res = await fakePdf(u, { format: 'png' }, 422);
    expect(res.body.code).toBe('bad_format');
    expect(destroy).toHaveBeenCalled();
    expect(await db.$count(pdfImports, eq(pdfImports.userId, u.id))).toBe(0);
  });

  it('a face on page 1 is offered as a photo, and becomes one only when accepted', async () => {
    const u = await verifiedUser();
    const id = (await fakePdf(u)).body.id as string;
    await runWorker(id, await cvPdf(CV), [[10, 10, 200, 200]]);
    const done = await get(u, `/me/imports/${id}`).expect(200);
    expect(done.body.photo.thumb).toMatch(/^https:\/\/res\.cloudinary\.com\/.+\/image\/authenticated\/s--/);
    expect(await db.$count(photos, eq(photos.userId, u.id))).toBe(0);

    const p = await post(u, `/me/photos/from-import/${id}`).expect(201);
    expect(p.body.photos ?? p.body).toBeDefined();
    expect(await db.$count(photos, eq(photos.userId, u.id))).toBe(1);
    await post(u, `/me/photos/from-import/${id}`).expect(201); // accepting twice adds nothing
    expect(await db.$count(photos, eq(photos.userId, u.id))).toBe(1);
  });

  it('no face: the copy is deleted and nothing is offered', async () => {
    const u = await verifiedUser();
    const id = (await fakePdf(u)).body.id as string;
    const { destroy } = await runWorker(id, await cvPdf(CV), []);
    expect(destroy).toHaveBeenCalledTimes(2); // the face copy, then the PDF itself
    expect((await get(u, `/me/imports/${id}`).expect(200)).body.photo).toBeNull();
    await post(u, `/me/photos/from-import/${id}`).expect(404);
    const [pdf] = await db.select().from(uploads).where(eq(uploads.userId, u.id));
    expect(await db.$count(uploads, eq(uploads.userId, u.id))).toBe(1); // only the PDF row…
    expect(pdf.status).toBe('deleted'); // …and its file is gone
  });

  it('only the first 3 pages are read', async () => {
    const u = await verifiedUser();
    const id = (await fakePdf(u)).body.id as string;
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const t of ['Name: Mim Akter', 'Profession: Tutor', 'Department of Botany', 'Hobbies: gardening']) {
      const page = doc.addPage([595, 842]);
      page.drawText(t, { x: 40, y: 700, size: 10, font });
      page.drawText('Some more words on this page, so it has a real text layer.', { x: 40, y: 600, size: 10, font });
    }
    await runWorker(id, await doc.save());
    const res = await get(u, `/me/imports/${id}`).expect(200);
    expect(res.body.pagesRead).toBe(3);
    expect(res.body.fields).toMatchObject({ name: 'Mim Akter', profession: 'Tutor' });
    expect(res.body.fields.hobbies).toBeUndefined(); // page 4
  });

  it('a failed last try marks the import failed, so the page stops waiting', async () => {
    const u = await verifiedUser();
    const id = (await fakePdf(u)).body.id as string;
    const destroy = jest.spyOn(cdn, 'destroy').mockResolvedValue(true);
    await worker.onFailed({ data: { importId: id }, attemptsMade: 3, opts: { attempts: 3 } } as Job<OcrJob>, new Error('boom'));
    expect(destroy).toHaveBeenCalledTimes(1);
    const res = await get(u, `/me/imports/${id}`).expect(200);
    expect(res.body).toMatchObject({ status: 'failed', error: 'We could not read that PDF.' });
  });
});
