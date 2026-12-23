import { execSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { testEnv } from './env';

/**
 * Builds a fresh `<db>_test` database (migrations + seed) once per test run.
 * It only ever touches a database whose name ends in `_test`.
 */
export default async function globalSetup(): Promise<void> {
  const { testName, adminUrl, env } = testEnv();
  if (!testName.endsWith('_test')) throw new Error('refusing to touch a non-test database');

  const admin = new PrismaClient({ datasourceUrl: adminUrl });
  try {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${testName}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${testName}"`);
  } finally {
    await admin.$disconnect();
  }

  const cwd = path.join(__dirname, '..');
  const opts = { cwd, env: { ...process.env, ...env }, stdio: 'pipe' as const };
  execSync('npx prisma migrate deploy', opts);
  execSync('npx tsx prisma/seed/index.ts', opts);

  const redis = new Redis(env.REDIS_URL);
  await redis.flushdb(); // db 1 only
  redis.disconnect();
}
