import type { PrismaClient } from '@prisma/client';
import { seedAdmin, type AdminResult } from './admin';
import { seedApprovalRules } from './approvals';
import { seedAuditGenesis } from './genesis';
import { seedPermissions } from './permissions';
import { seedReference } from './reference';
import { seedRoles } from './roles';
import { seedSettings } from './settings';

/**
 * What an empty database needs before anyone can log in: system data and one admin. No factories, items, parties or
 * documents. Safe to run again: nothing an admin changed is overwritten.
 */
export async function bootstrap(
  prisma: PrismaClient,
  adminPassword?: string,
): Promise<AdminResult> {
  await seedAuditGenesis(prisma);
  await seedPermissions(prisma);
  await seedRoles(prisma);
  await seedReference(prisma);
  await seedApprovalRules(prisma);
  await seedSettings(prisma);
  return seedAdmin(prisma, adminPassword);
}
