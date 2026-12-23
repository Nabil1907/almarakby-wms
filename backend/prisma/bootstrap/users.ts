import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { hashPassword } from '../../src/modules/auth/password';

export const ADMIN_USERNAME = 'admin';
export const OWNER_USERNAME = 'owner';
const MIN_LENGTH = 8; // the same rule as ChangePasswordDto

/** The owner's account as it was before a reset. */
export interface KeptAccount {
  fullNameAr: string;
  fullNameEn: string;
  phone: string | null;
  preferredLanguage: string;
  passwordHash: string;
  mustChangePassword: boolean;
}

export interface FirstUsersResult {
  /** Usernames created by this run. */
  created: string[];
  /** Random passwords by username, for the accounts that were given none. Never print or log them. */
  generated: Record<string, string>;
}

/**
 * The first two users: `admin` sets the system up, `owner` runs the business and has no administration rights.
 * An existing user is left alone, password included.
 */
export async function seedFirstUsers(
  prisma: PrismaClient,
  options: { adminPassword?: string; owner?: KeptAccount } = {},
): Promise<FirstUsersResult> {
  const { adminPassword, owner } = options;
  if (adminPassword && adminPassword.length < MIN_LENGTH)
    throw new Error(`ADMIN_INITIAL_PASSWORD must be at least ${MIN_LENGTH} characters`);

  const result: FirstUsersResult = { created: [], generated: {} };
  const passwordFor = (username: string) => {
    const password = randomBytes(12).toString('base64url');
    result.generated[username] = password;
    return password;
  };
  const roleOf = async (code: string) => {
    const role = await prisma.role.findUniqueOrThrow({ where: { code } });
    return { create: { roleId: role.id, scopeType: 'ALL' as const } };
  };
  const missing = async (username: string) =>
    !(await prisma.user.findUnique({ where: { username } }));

  if (await missing(ADMIN_USERNAME)) {
    await prisma.user.create({
      data: {
        username: ADMIN_USERNAME,
        fullNameAr: 'مدير النظام',
        fullNameEn: 'System Admin',
        passwordHash: await hashPassword(adminPassword || passwordFor(ADMIN_USERNAME)),
        isSuperAdmin: true,
        mustChangePassword: true,
        userRoles: await roleOf('super_admin'),
      },
    });
    result.created.push(ADMIN_USERNAME);
  }
  if (await missing(OWNER_USERNAME)) {
    await prisma.user.create({
      data: {
        ...(owner ?? {
          fullNameAr: 'المالك',
          fullNameEn: 'Owner',
          passwordHash: await hashPassword(passwordFor(OWNER_USERNAME)),
          mustChangePassword: true,
        }),
        username: OWNER_USERNAME,
        isSuperAdmin: false,
        userRoles: await roleOf('owner'),
      },
    });
    result.created.push(OWNER_USERNAME);
  }
  return result;
}

/** What a reset must carry over so the owner logs in as before. Null when there is no owner account. */
export function readOwnerAccount(prisma: PrismaClient): Promise<KeptAccount | null> {
  return prisma.user.findUnique({
    where: { username: OWNER_USERNAME },
    select: {
      fullNameAr: true,
      fullNameEn: true,
      phone: true,
      preferredLanguage: true,
      passwordHash: true,
      mustChangePassword: true,
    },
  });
}
