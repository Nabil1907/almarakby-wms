import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { seedApprovalRules } from './approvals';
import { seedPermissions } from './permissions';
import { grantNewKeys } from './roles';

/** `pnpm db:grants`: new permission keys for the roles of a running system, and the approval rules it does not have yet. */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await seedPermissions(prisma);
    await seedApprovalRules(prisma);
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
