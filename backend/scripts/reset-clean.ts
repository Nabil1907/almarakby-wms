import 'dotenv/config';
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import Redis from 'ioredis';
import { uploadsDir } from '../src/common/uploads';
import { resetRefusal } from './reset-guard';

/** `pnpm db:reset:clean --yes`: an empty development system with system data and one admin. */
async function main(): Promise<void> {
  const refusal = resetRefusal(process.env, process.argv.slice(2));
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const run = (command: string) => execSync(command, { stdio: 'inherit' });

  run('npx prisma migrate reset --force --skip-seed');

  const uploads = uploadsDir();
  const entries = existsSync(uploads) ? readdirSync(uploads) : [];
  for (const entry of entries) rmSync(join(uploads, entry), { recursive: true, force: true });
  console.log(`✔ uploaded files cleared (${uploads})`);

  // Only the Redis database named in REDIS_URL: queues and cached permissions.
  const redis = new Redis(process.env.REDIS_URL!);
  await redis.flushdb();
  redis.disconnect();
  console.log('✔ Redis database cleared');

  run('npx tsx prisma/bootstrap/index.ts');
  console.log('Done. Restart the backend if it was running: its scheduled jobs were in Redis.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
