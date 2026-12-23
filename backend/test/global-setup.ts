import { execSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { bootstrap } from '../prisma/bootstrap/bootstrap';
import { testEnv, workerDatabase, WORKERS } from './env';
import { seedFixtures } from './fixtures';
import { saveBaseline } from './reset-database';

/**
 * Once per run: builds a fresh test database (`backend/.env.test`), migrates it, adds the bootstrap data and the test
 * fixtures, and remembers that state.
 * Each jest worker gets a copy of that database; `setup-suite.ts` goes back to the seeded state before every test file.
 */
export default async function globalSetup(): Promise<void> {
  const { testName, adminUrl, env } = testEnv();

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

  Object.assign(process.env, env);
  const prisma = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  try {
    await bootstrap(prisma, 'Bootstrap@1234');
    await seedFixtures(prisma);
    await saveBaseline(prisma);
  } finally {
    await prisma.$disconnect();
  }
  const cloner = new PrismaClient({ datasourceUrl: adminUrl });
  try {
    for (let worker = 1; worker <= WORKERS; worker++) {
      const copy = workerDatabase(testName, worker);
      await cloner.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${copy}" WITH (FORCE)`);
      await cloner.$executeRawUnsafe(`CREATE DATABASE "${copy}" TEMPLATE "${testName}"`);
    }
  } finally {
    await cloner.$disconnect();
  }
}
