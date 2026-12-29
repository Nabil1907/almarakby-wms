import type { PrismaClient } from '@prisma/client';
import { seedApprovalRules } from './approvals';
import { seedAuditGenesis } from './genesis';
import { seedPermissions } from './permissions';
import { seedProduction } from './production';
import { seedReference } from './reference';
import { seedRoles } from './roles';
import { seedSettings } from './settings';
import { seedFirstUsers, type FirstUsersResult, type KeptAccount } from './users';

/**
 * What an empty database needs before anyone can log in: system data, the `admin` user and the `owner` user. No
 * factories, items, parties or documents. Safe to run again: nothing an admin changed is overwritten.
 */
export async function bootstrap(
  prisma: PrismaClient,
  options: { adminPassword?: string; owner?: KeptAccount } = {},
): Promise<FirstUsersResult> {
  await seedAuditGenesis(prisma);
  await seedPermissions(prisma);
  await seedRoles(prisma);
  await seedReference(prisma);
  await seedApprovalRules(prisma);
  await seedProduction(prisma);
  await seedSettings(prisma);
  return seedFirstUsers(prisma, options);
}
