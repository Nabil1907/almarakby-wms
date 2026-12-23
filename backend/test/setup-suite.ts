import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { restoreBaseline } from './reset-database';

// Jest does not apply the project's own `testTimeout` to every test, so it is set here too.
jest.setTimeout(40_000);

// Before each test file: a clean database and no cached permissions left by the previous file.
beforeAll(async () => {
  const prisma = new PrismaClient();
  const redis = new Redis(process.env.REDIS_URL!);
  try {
    await restoreBaseline(prisma);
    await redis.flushdb(); // the test Redis db only (see env.ts)
  } finally {
    await prisma.$disconnect();
    redis.disconnect();
  }
});
