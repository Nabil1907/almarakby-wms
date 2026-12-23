import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'dotenv';

const ENV_FILE = path.join(__dirname, '..', '.env.test');

export function databaseName(url: string | undefined): string {
  return url ? new URL(url).pathname.replace(/^\//, '') : '';
}

/** The guard: nothing in the e2e suite may run against a database whose name does not end in `_test`. */
export function assertTestDatabase(url: string | undefined = process.env.DATABASE_URL): string {
  const name = databaseName(url);
  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to run e2e tests against database "${name || '(none)'}": its name must end in "_test". ` +
        'Run them with `pnpm test:e2e`, which reads backend/.env.test.',
    );
  }
  return name;
}

/** How many test files run at once (`--maxWorkers` in package.json). Each worker has its own database. */
export const WORKERS = 7;

/** `almarakby_test` → `almarakby_w2_test` for the second worker. */
export const workerDatabase = (name: string, worker: number) =>
  name.replace(/_test$/, `_w${worker}_test`);

/**
 * Test environment from `backend/.env.test`, never the dev data. With a worker number, that worker's own copy of the
 * database and its own Redis db (the one in the file, plus the worker's position), so files can run side by side.
 */
export function testEnv(worker?: number) {
  if (!existsSync(ENV_FILE)) {
    throw new Error('backend/.env.test is missing. Create it as shown in the README ("Tests").');
  }
  const file = parse(readFileSync(ENV_FILE));
  const testName = assertTestDatabase(file.DATABASE_URL);
  const redis = new URL(file.REDIS_URL ?? 'redis://localhost:6379/1');
  if (!/^\/[1-9]\d*$/.test(redis.pathname)) {
    throw new Error(
      'REDIS_URL in backend/.env.test must name a database other than 0 (for example redis://localhost:6379/1).',
    );
  }
  const database = new URL(file.DATABASE_URL);
  // Seven files side by side, each with an app and a raw client: stay well below Postgres's 100 connections.
  if (!database.searchParams.has('connection_limit'))
    database.searchParams.set('connection_limit', '6');
  if (worker) {
    database.pathname = `/${workerDatabase(testName, worker)}`;
    redis.pathname = `/${Number(redis.pathname.slice(1)) + worker - 1}`;
  }
  const admin = new URL(file.DATABASE_URL);
  admin.pathname = '/postgres';
  admin.search = '';
  return {
    testName,
    adminUrl: admin.toString(),
    env: {
      DATABASE_URL: database.toString(),
      REDIS_URL: redis.toString(),
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef',
      JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef',
      CORS_ORIGIN: 'http://localhost:5173',
      UPLOADS_DIR: path.join(tmpdir(), 'almarakby-e2e-uploads', String(worker ?? 0)),
    },
  };
}
