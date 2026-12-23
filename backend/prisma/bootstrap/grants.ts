import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { seedPermissions } from './permissions';
import { grantNewKeys } from './roles';

/** `pnpm db:grants`: new permission keys for the roles of a running system, and nothing else. */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await seedPermissions(prisma);
    const added = await grantNewKeys(prisma);
    for (const a of added) console.log(`+ ${a}`);
    console.log(`✔ ${added.length} permission(s) added to existing roles`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
