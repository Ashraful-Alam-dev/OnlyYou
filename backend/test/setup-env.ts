// Runs before every integration test file and points the app at the test database and
// the test Redis prefix. process.env wins over backend/.env, so these overrides stick.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Jest gives each test file its own copy of process.env, so copy the values in explicitly.
const fileEnv = parseEnv(readFileSync('.env', 'utf8'));
for (const [key, value] of Object.entries(fileEnv)) {
  if (process.env[key] === undefined) process.env[key] = value;
}

if (!fileEnv.TEST_DATABASE_URL || !fileEnv.TEST_REDIS_PREFIX) {
  throw new Error('TEST_DATABASE_URL and TEST_REDIS_PREFIX must be set in backend/.env');
}
process.env.DATABASE_URL = fileEnv.TEST_DATABASE_URL;
process.env.REDIS_PREFIX = fileEnv.TEST_REDIS_PREFIX;
