import { validateEnv } from './env.validation';

const good = {
  DATABASE_URL: 'postgresql://u:p@h/db',
  REDIS_URL: 'redis://default:p@h:1',
  REDIS_PREFIX: 'oy',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  ACCESS_TOKEN_TTL_SECONDS: '900',
  REFRESH_TOKEN_TTL_DAYS: '7',
  OTP_TTL_MINUTES: '10',
  ALLOWED_EMAIL_DOMAINS: 'sust.edu,student.sust.edu',
  MIN_AGE: '18',
  CLOUDINARY_CLOUD_NAME: 'c',
  CLOUDINARY_API_KEY: 'k',
  CLOUDINARY_API_SECRET: 's',
  CLOUDINARY_FOLDER: 'onlyyou',
  BREVO_API_KEY: 'xkeysib-abc',
  BREVO_SENDER_EMAIL: 'a@student.sust.edu',
  BREVO_SENDER_NAME: 'OnlyYou',
  EMBEDDING_PROVIDER: 'transformers',
  TRANSFORMER_MODEL: 'Xenova/all-MiniLM-L6-v2',
  EMBEDDING_DIMS: '384',
  MODEL_CACHE_DIR: './.models',
  GEMINI_API_KEY: '',
  OCR_LANGS: 'eng+ben',
  OCR_MAX_PAGES: '3',
  API_PORT: '4100',
  WEB_ORIGIN: 'http://localhost:3100',
  APP_TIMEZONE: 'Asia/Dhaka',
};

describe('validateEnv', () => {
  it('accepts a complete env and converts numbers', () => {
    const env = validateEnv(good);
    expect(env.API_PORT).toBe(4100);
    expect(env.GEMINI_API_KEY).toBeUndefined(); // blank optional key = missing
  });

  it('lists every problem at once', () => {
    const { DATABASE_URL: _db, ...rest } = good;
    let message = '';
    try {
      validateEnv({ ...rest, BREVO_API_KEY: 'nope', MIN_AGE: '16' });
    } catch (err) {
      message = (err as Error).message;
    }
    for (const key of ['DATABASE_URL', 'BREVO_API_KEY', 'MIN_AGE']) {
      expect(message).toContain(key);
    }
  });

  it('rejects a bad email domain list', () => {
    expect(() => validateEnv({ ...good, ALLOWED_EMAIL_DOMAINS: '@sust.edu' })).toThrow(
      /ALLOWED_EMAIL_DOMAINS/,
    );
  });
});
