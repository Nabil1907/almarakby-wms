import type { PrismaClient } from '@prisma/client';
import { hashPassword } from '../../src/modules/auth/password';

export const PASSWORD = 'Demo@1234';

/** The bootstrap's `admin` and `owner` get the test password; the rest are one user per role, scoped the way the tests expect. */
const USERS: { username: string; role: string; factory?: 'F1' | 'F2' }[] = [
  { username: 'mohamed', role: 'purchasing_sales' },
  { username: 'gamal', role: 'warehouse_manager', factory: 'F1' },
  { username: 'sameh', role: 'warehouse_manager', factory: 'F2' },
  { username: 'keeper1', role: 'storekeeper', factory: 'F1' },
  { username: 'keeper2', role: 'storekeeper', factory: 'F2' },
  { username: 'acct', role: 'accountant' },
  { username: 'mgamal', role: 'invoicing' },
];

export async function seedUsers(prisma: PrismaClient): Promise<void> {
  const passwordHash = await hashPassword(PASSWORD);
  await prisma.user.updateMany({
    where: { username: { in: ['admin', 'owner'] } },
    data: { passwordHash, mustChangePassword: false },
  });
  for (const u of USERS) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: u.role } });
    const factory = u.factory
      ? await prisma.factory.findUniqueOrThrow({ where: { code: u.factory } })
      : null;
    await prisma.user.create({
      data: {
        username: u.username,
        fullNameAr: `مستخدم ${u.username}`,
        fullNameEn: `User ${u.username}`,
        passwordHash,
        userRoles: {
          create: {
            roleId: role.id,
            scopeType: factory ? 'FACTORY' : 'ALL',
            factoryId: factory?.id ?? null,
          },
        },
      },
    });
  }
}
