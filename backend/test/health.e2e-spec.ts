import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bootApp } from './helpers';

describe('GET /api/health', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await bootApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('reports PostgreSQL, pgvector, Redis and Cloudinary as up', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.body).toEqual({
      status: 'ok',
      db: 'up',
      pgvector: 'up',
      redis: 'up',
      cloudinary: 'up',
    });
  });

  it('unknown routes answer with a plain JSON 404', async () => {
    const res = await request(app.getHttpServer()).get('/api/nope').expect(404);
    expect(res.body.statusCode).toBe(404);
  });
});
