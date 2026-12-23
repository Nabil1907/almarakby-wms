import type { Prisma, PrismaClient } from '@prisma/client';
import { assertTestDatabase } from './env';

const BASELINE = 'test_baseline';

/** `pnpm test:e2e` owns the whole database, so the append-only triggers are switched off for the reset only. */
const bypassTriggers = (tx: Prisma.TransactionClient) =>
  tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);

async function tables(tx: Prisma.TransactionClient): Promise<string[]> {
  const rows = await tx.$queryRawUnsafe<{ t: string }[]>(
    `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`,
  );
  return rows.map((r) => r.t);
}

/** Remembers the freshly seeded state (rows and sequences), once per run. */
export async function saveBaseline(prisma: PrismaClient): Promise<void> {
  assertTestDatabase();
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${BASELINE} CASCADE`);
      await tx.$executeRawUnsafe(`CREATE SCHEMA ${BASELINE}`);
      for (const t of await tables(tx))
        await tx.$executeRawUnsafe(`CREATE TABLE ${BASELINE}."${t}" AS TABLE public."${t}"`);
      await tx.$executeRawUnsafe(
        `CREATE TABLE ${BASELINE}."_sequences" AS
           SELECT sequencename::text AS name, COALESCE(last_value, start_value) AS value, last_value IS NOT NULL AS called
           FROM pg_sequences WHERE schemaname = 'public'`,
      );
    },
    { timeout: 60_000 },
  );
}

/** Truncates every table and puts the seeded rows back, so no test file sees what another one wrote. */
export async function restoreBaseline(prisma: PrismaClient): Promise<void> {
  assertTestDatabase();
  await prisma.$transaction(
    async (tx) => {
      await bypassTriggers(tx);
      const names = await tables(tx);
      await tx.$executeRawUnsafe(`TRUNCATE ${names.map((t) => `public."${t}"`).join(', ')}`);
      for (const t of names)
        await tx.$executeRawUnsafe(`INSERT INTO public."${t}" SELECT * FROM ${BASELINE}."${t}"`);
      await tx.$executeRawUnsafe(
        `SELECT setval(('public.' || quote_ident(name))::regclass, value, called) FROM ${BASELINE}."_sequences"`,
      );
    },
    { timeout: 60_000 },
  );
}

/** An empty database, as right after the migrations. For the bootstrap test. */
export async function emptyDatabase(prisma: PrismaClient): Promise<void> {
  assertTestDatabase();
  await prisma.$transaction(async (tx) => {
    await bypassTriggers(tx);
    const names = (await tables(tx)).map((t) => `public."${t}"`);
    await tx.$executeRawUnsafe(`TRUNCATE ${names.join(', ')} RESTART IDENTITY`);
  });
}
