import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { restoreBaseline } from './reset-database';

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
