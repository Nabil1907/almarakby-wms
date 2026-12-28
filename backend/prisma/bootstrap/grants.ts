import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { seedApprovalRules } from './approvals';
import { seedPermissions } from './permissions';
import { seedProduction } from './production';
import { createMissingRoles, grantNewKeys } from './roles';

/**
 * `pnpm db:grants`: what a new version adds to a running system. New permission keys for its roles, and the system
 * roles, approval rules and production stages it does not have yet. Whatever an admin edited stays as it is.
 */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await seedPermissions(prisma);
    await seedApprovalRules(prisma);
    for (const code of await createMissingRoles(prisma)) console.log(`+ role ${code}`);
    const stages = await seedProduction(prisma);
    if (stages) console.log(`+ ${stages} production stage(s) with their steps`);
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
