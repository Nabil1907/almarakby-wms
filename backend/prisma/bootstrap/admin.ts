import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { hashPassword } from '../../src/modules/auth/password';

export const ADMIN_USERNAME = 'admin';
const MIN_LENGTH = 8; // the same rule as ChangePasswordDto

export interface AdminResult {
  created: boolean;
  /** Only when no password was given: shown once by the seed output and stored nowhere. */
  generatedPassword?: string;
}

/** The first user. An existing admin is left alone, password included. */
export async function seedAdmin(
  prisma: PrismaClient,
  initialPassword?: string,
): Promise<AdminResult> {
  if (await prisma.user.findUnique({ where: { username: ADMIN_USERNAME } }))
    return { created: false };

  if (initialPassword && initialPassword.length < MIN_LENGTH)
    throw new Error(`ADMIN_INITIAL_PASSWORD must be at least ${MIN_LENGTH} characters`);
  const password = initialPassword || randomBytes(12).toString('base64url');

  const owner = await prisma.role.findUniqueOrThrow({ where: { code: 'owner' } });
  await prisma.user.create({
    data: {
      username: ADMIN_USERNAME,
      fullNameAr: 'مدير النظام',
      fullNameEn: 'System Admin',
      passwordHash: await hashPassword(password),
      isSuperAdmin: true,
      mustChangePassword: true,
      userRoles: { create: { roleId: owner.id, scopeType: 'ALL' } },
    },
  });
  return initialPassword ? { created: true } : { created: true, generatedPassword: password };
}
