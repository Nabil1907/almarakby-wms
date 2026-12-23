import 'dotenv/config';
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { bootstrap } from '../prisma/bootstrap/bootstrap';
import { reportFirstUsers } from '../prisma/bootstrap/first-passwords';
import { readOwnerAccount, type KeptAccount } from '../prisma/bootstrap/users';
import { uploadsDir } from '../src/common/uploads';
import { clearAppKeys } from './app-redis';
import { resetRefusal } from './reset-guard';

async function withPrisma<T>(work: (prisma: PrismaClient) => Promise<T>): Promise<T> {
  const prisma = new PrismaClient();
  try {
    return await work(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

/** Any failure except "this database has no tables yet" stops the reset, so the owner's password is never lost. */
async function currentOwner(): Promise<KeptAccount | null> {
  try {
    return await withPrisma(readOwnerAccount);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2021') return null;
    throw e;
  }
}

/** `pnpm db:reset:clean --yes`: an empty system with system data, `admin`, and the owner's account as it was. */
async function main(): Promise<void> {
  const refusal = resetRefusal(process.env, process.argv.slice(2));
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const owner = await currentOwner();

  execSync('npx prisma migrate reset --force --skip-seed', { stdio: 'inherit' });

  const users = await withPrisma((prisma) =>
    bootstrap(prisma, {
      adminPassword: process.env.ADMIN_INITIAL_PASSWORD,
      owner: owner ?? undefined,
    }),
  );
  console.log('✔ system data is in place');
  reportFirstUsers(users);
  if (owner) console.log('✔ the owner keeps the same username and password');

  const uploads = uploadsDir();
  const entries = existsSync(uploads) ? readdirSync(uploads) : [];
  for (const entry of entries) rmSync(join(uploads, entry), { recursive: true, force: true });
  console.log(`✔ uploaded files cleared (${uploads})`);

  const redis = new Redis(process.env.REDIS_URL!);
  try {
    console.log(`✔ ${await clearAppKeys(redis)} of this app's Redis keys cleared`);
  } finally {
    redis.disconnect();
  }
  console.log('Done. Restart the backend if it was running: its scheduled jobs were in Redis.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
