import type { INestApplication } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { bootstrap } from '../prisma/bootstrap/bootstrap';
import { resetRefusal } from '../scripts/reset-guard';
import { AuditService } from '../src/modules/audit/audit.service';
import { StockIntegrityService } from '../src/modules/stock/stock-integrity.service';
import { createApp, http, login } from './helpers';
import { emptyDatabase } from './reset-database';

const FIRST = 'First@Pass1';

describe('bootstrap: an empty database with one admin', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;

  const counts = async () => {
    const out: Record<string, number> = {};
    for (const m of Prisma.dmmf.datamodel.models) {
      const key = m.name[0].toLowerCase() + m.name.slice(1);
      const delegate = (prisma as unknown as Record<string, { count(): Promise<number> }>)[key];
      const n = await delegate.count();
      if (n > 0) out[m.name] = n;
    }
    return out;
  };

  beforeAll(async () => {
    await emptyDatabase(prisma);
    await bootstrap(prisma, FIRST);
    app = await createApp();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('creates system data, one admin and nothing else, and a second run changes nothing', async () => {
    const first = await counts();
    // Anything not in this list is business data and must be empty.
    expect(Object.keys(first).sort()).toEqual(
      [
        'ApprovalRule',
        'AuditLog',
        'Category',
        'Color',
        'Currency',
        'CurrencyRateHistory',
        'Customer',
        'Permission',
        'Role',
        'RolePermission',
        'Setting',
        'Unit',
        'User',
        'UserRole',
      ].sort(),
    );
    expect(first).toMatchObject({ User: 1, UserRole: 1, AuditLog: 1, Customer: 1, Color: 24 });
    expect(await prisma.customer.count({ where: { isSystemUnknownOwner: true } })).toBe(1);

    const admin = await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } });
    const again = await bootstrap(prisma, 'Another@Pass1');
    expect(again).toEqual({ created: false });
    expect(await counts()).toEqual(first);
    const after = await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } });
    expect(after.passwordHash).toBe(admin.passwordHash);
  });

  it('starts the audit chain with "system bootstrap", and the chain and stock verify clean', async () => {
    const row = await prisma.auditLog.findFirstOrThrow({ orderBy: { id: 'asc' } });
    expect(row).toMatchObject({
      action: 'system.bootstrap',
      reason: 'system bootstrap',
      prevHash: null,
    });
    expect(await app.get(AuditService).verifyFull()).toMatchObject({ ok: true });
    expect(await app.get(StockIntegrityService).check()).toMatchObject({ ok: true });
  });

  it('makes the admin change the password before anything else', async () => {
    const first = await login(app, 'admin', FIRST);
    await http(app).get('/customers').set(first.auth).expect(403);
    await http(app)
      .post('/me/password')
      .set(first.auth)
      .send({ currentPassword: FIRST, newPassword: 'Second@Pass1' })
      .expect((r) => expect(r.status).toBeLessThan(300));
    const second = await login(app, 'admin', 'Second@Pass1');
    // The reserved "unknown owner" row exists but is never listed.
    const customers = await http(app).get('/customers').set(second.auth).expect(200);
    expect(customers.body).toMatchObject({ items: [], total: 0 });
    const tree = await http(app).get('/structure/tree').set(second.auth).expect(200);
    expect(tree.body.factories).toEqual([]);
  });

  it('generates a password when none is given, and refuses a short one', async () => {
    await emptyDatabase(prisma);
    await expect(bootstrap(prisma, 'short')).rejects.toThrow('ADMIN_INITIAL_PASSWORD');
    const { generatedPassword } = await bootstrap(prisma);
    expect(generatedPassword!.length).toBeGreaterThanOrEqual(12);
    await login(app, 'admin', generatedPassword);
  });
});

describe('db:reset:clean guard', () => {
  const env = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/dev',
    REDIS_URL: 'redis://localhost:6379',
  };

  it('runs only on localhost, outside production, with --yes', () => {
    expect(resetRefusal(env, ['--yes'])).toBeNull();
    expect(resetRefusal(env, [])).toContain('--yes');
    expect(resetRefusal({ ...env, NODE_ENV: 'production' }, ['--yes'])).toContain('production');
    expect(
      resetRefusal({ ...env, DATABASE_URL: 'postgresql://u:p@db.example.com/x' }, ['--yes']),
    ).toContain('db.example.com');
    expect(resetRefusal({ ...env, REDIS_URL: 'redis://cache.example.com' }, ['--yes'])).toContain(
      'cache.example.com',
    );
    expect(resetRefusal({}, ['--yes'])).toContain('DATABASE_URL');
  });
});
