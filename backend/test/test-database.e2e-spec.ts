import { PrismaClient } from '@prisma/client';
import { assertTestDatabase, databaseName } from './env';
import { restoreBaseline } from './reset-database';

describe('test database (e2e)', () => {
  const prisma = new PrismaClient();
  afterAll(() => prisma.$disconnect());

  it('is connected to a database whose name ends in _test', async () => {
    const [{ name }] = await prisma.$queryRaw<
      { name: string }[]
    >`SELECT current_database() AS name`;
    expect(name).toMatch(/_test$/);
    expect(name).toBe(databaseName(process.env.DATABASE_URL));
  });

  it('refuses any other database', () => {
    expect(() =>
      assertTestDatabase('postgresql://u:p@localhost:5432/almarakby?schema=public'),
    ).toThrow(/Refusing/);
    expect(() => assertTestDatabase('postgresql://u:p@localhost:5432/almarakby_test_old')).toThrow(
      /Refusing/,
    );
    expect(() => assertTestDatabase('')).toThrow(/Refusing/);
  });

  it('goes back to the seeded rows, append-only tables included', async () => {
    const before = [await prisma.customer.count(), await prisma.auditLog.count()];
    await prisma.customer.create({
      data: { nameAr: 'عميل مؤقت', type: 'RETAIL', searchText: 'tmp' },
    });
    await prisma.auditLog.create({
      data: { action: 'tmp', entityType: 'tmp', result: 'SUCCESS', prevHash: 'x', hash: 'y' },
    });
    await restoreBaseline(prisma);
    expect([await prisma.customer.count(), await prisma.auditLog.count()]).toEqual(before);
    await expect(prisma.$executeRaw`TRUNCATE audit_log`).rejects.toThrow(/append-only/);
  });
});
