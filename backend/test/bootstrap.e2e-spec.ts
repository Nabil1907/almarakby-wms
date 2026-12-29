import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { bootstrap } from '../prisma/bootstrap/bootstrap';
import { reportFirstUsers } from '../prisma/bootstrap/first-passwords';
import { readOwnerAccount } from '../prisma/bootstrap/users';
import { clearAppKeys } from '../scripts/app-redis';
import { resetRefusal } from '../scripts/reset-guard';
import { hashPassword } from '../src/modules/auth/password';
import { AuditService } from '../src/modules/audit/audit.service';
import { StockIntegrityService } from '../src/modules/stock/stock-integrity.service';
import { createApp, http, login } from './helpers';
import { emptyDatabase } from './reset-database';

const FIRST = 'First@Pass1';

describe('bootstrap: an empty database with an admin and the owner', () => {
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
    await bootstrap(prisma, { adminPassword: FIRST });
    app = await createApp();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('creates system data, the admin, the owner and nothing else, and a second run changes nothing', async () => {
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
        'ProductionStage',
        'ProductionStep',
        'Role',
        'RolePermission',
        'Setting',
        'Unit',
        'User',
        'UserRole',
      ].sort(),
    );
    expect(first).toMatchObject({ User: 2, UserRole: 2, AuditLog: 1, Customer: 1, Color: 24 });
    expect(await prisma.customer.count({ where: { isSystemUnknownOwner: true } })).toBe(1);

    const admin = await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } });
    const again = await bootstrap(prisma, { adminPassword: 'Another@Pass1' });
    expect(again).toEqual({ created: [], generated: {} });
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
    await expect(bootstrap(prisma, { adminPassword: 'short' })).rejects.toThrow(
      'ADMIN_INITIAL_PASSWORD',
    );
    const { generated } = await bootstrap(prisma);
    expect(Object.keys(generated)).toEqual(['admin', 'owner']);
    for (const [username, password] of Object.entries(generated)) {
      expect(password.length).toBeGreaterThanOrEqual(12);
      await login(app, username, password);
    }
  });

  it('keeps the account the owner had before a reset, but never as a super admin', async () => {
    await emptyDatabase(prisma);
    await bootstrap(prisma);
    await prisma.user.update({
      where: { username: 'owner' },
      data: {
        fullNameAr: 'الحاج اختبار',
        passwordHash: await hashPassword('Kept@Pass1'),
        mustChangePassword: false,
        isSuperAdmin: true,
      },
    });
    const kept = (await readOwnerAccount(prisma))!;
    await emptyDatabase(prisma);
    const { generated } = await bootstrap(prisma, { owner: kept });
    expect(Object.keys(generated)).toEqual(['admin']);
    const { auth } = await login(app, 'owner', 'Kept@Pass1');
    const me = await http(app).get('/me').set(auth).expect(200);
    expect(me.body).toMatchObject({ fullNameAr: 'الحاج اختبار', isSuperAdmin: false });
  });

  it('writes random passwords to a private file and never to the console', () => {
    const folder = mkdtempSync(join(tmpdir(), 'wms-first-'));
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const file = reportFirstUsers(
        { created: ['admin', 'owner'], generated: { admin: 'secret-one' } },
        folder,
      )!;
      expect(readFileSync(file, 'utf8')).toBe('admin: secret-one\n');
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(JSON.stringify(log.mock.calls)).not.toContain('secret-one');
      expect(reportFirstUsers({ created: [], generated: {} }, folder)).toBeNull();
    } finally {
      log.mockRestore();
      rmSync(folder, { recursive: true });
    }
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

  it('removes only this app keys from Redis: other programs may share the database', async () => {
    const redis = new Redis(process.env.REDIS_URL!); // the test Redis database
    const mine = [
      'bull:audit-verify:meta',
      'bull:stock-integrity:id',
      'perm:0b7a3f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
    ];
    const others = ['iam:sess:1', 'bull:mailer:meta', 'perm:someone-else'];
    try {
      for (const key of [...mine, ...others]) await redis.set(key, '1');
      await clearAppKeys(redis);
      expect(await redis.exists(...mine)).toBe(0);
      expect(await redis.exists(...others)).toBe(others.length);
    } finally {
      await redis.del(...mine, ...others);
      redis.disconnect();
    }
  });
});
