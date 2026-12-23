import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Response } from 'supertest';
import { createApp, factoryIds, http, login, makeUser } from './helpers';

const TEMP = 'Temp#Secret99';

describe('audit (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let sysadmin: Awaited<ReturnType<typeof login>>;
  let adminId: string;
  let F: Awaited<ReturnType<typeof factoryIds>>;
  let tamperedId: bigint;

  beforeAll(async () => {
    app = await createApp();
    sysadmin = await login(app, 'admin');
    adminId = (await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } })).id;
    F = await factoryIds(prisma);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  /** Runs one admin call and checks that it wrote exactly one audit row, by the owner. */
  async function step(action: string, call: () => Promise<Response>, expectedStatus = 200) {
    const before = await prisma.auditLog.count();
    const res = await call();
    expect(res.status).toBe(expectedStatus);
    expect(await prisma.auditLog.count()).toBe(before + 1);
    const row = await prisma.auditLog.findFirstOrThrow({ orderBy: { id: 'desc' } });
    expect(row.action).toBe(action);
    expect(row.userId).toBe(adminId);
    expect(row.result).toBe('SUCCESS');
    expect(row.requestId).toBe(res.headers['x-request-id']);
    return {
      res,
      row,
      before: row.before as Record<string, unknown> | null,
      after: row.after as Record<string, unknown> | null,
    };
  }

  it('every admin endpoint writes exactly one audit row with the right before and after', async () => {
    const o = () => sysadmin.auth;
    const targetPlain = await makeUser(prisma);
    await login(app, targetPlain.username); // one live session to revoke

    // users
    const created = await step(
      'users.create',
      () =>
        http(app)
          .post('/users')
          .set(o())
          .send({
            username: `aud_${Date.now()}`,
            fullNameAr: 'مستخدم تدقيق',
            fullNameEn: 'Audit User',
            temporaryPassword: TEMP,
          }),
      201,
    );
    expect(created.before).toBeNull();
    expect(created.after).toMatchObject({
      fullNameAr: 'مستخدم تدقيق',
      fullNameEn: 'Audit User',
      mustChangePassword: true,
    });
    const userId = created.res.body.id as string;

    const upd = await step('users.update', () =>
      http(app).patch(`/users/${userId}`).set(o()).send({ fullNameAr: 'اسم جديد' }),
    );
    // Both names stay in the diff when either one changes.
    expect(upd.before).toEqual({ fullNameAr: 'مستخدم تدقيق', fullNameEn: 'Audit User' });
    expect(upd.after).toEqual({ fullNameAr: 'اسم جديد', fullNameEn: 'Audit User' });

    const deact = await step('users.deactivate', () =>
      http(app).post(`/users/${userId}/deactivate`).set(o()),
    );
    expect(deact.before).toEqual({ isActive: true });
    expect(deact.after).toEqual({ isActive: false });
    const act = await step('users.activate', () =>
      http(app).post(`/users/${userId}/activate`).set(o()),
    );
    expect(act.after).toEqual({ isActive: true });

    await step(
      'users.reset_password',
      () =>
        http(app)
          .post(`/users/${userId}/reset-password`)
          .set(o())
          .send({ temporaryPassword: TEMP }),
      204,
    );
    const revoke = await step('users.revoke_sessions', () =>
      http(app).post(`/users/${targetPlain.id}/revoke-sessions`).set(o()),
    );
    expect(revoke.before).toEqual({ activeSessions: 1 });
    expect(revoke.after).toEqual({ activeSessions: 0 });

    // user roles
    const storekeeper = await prisma.role.findUniqueOrThrow({ where: { code: 'storekeeper' } });
    const assign = await step(
      'users.role_assign',
      () =>
        http(app)
          .post(`/users/${userId}/roles`)
          .set(o())
          .send({ roleId: storekeeper.id, scopeType: 'FACTORY', factoryId: F.F1 }),
      201,
    );
    expect(assign.after).toMatchObject({
      role: 'storekeeper',
      scopeType: 'FACTORY',
      factoryId: F.F1,
    });
    const removed = await step(
      'users.role_remove',
      () => http(app).delete(`/users/${userId}/roles/${assign.res.body.id}`).set(o()),
      204,
    );
    expect(removed.before).toMatchObject({ role: 'storekeeper' });
    expect(removed.after).toBeNull();

    // roles
    const code = `aud_${Date.now()}`;
    const role = await step(
      'roles.create',
      () =>
        http(app).post('/roles').set(o()).send({ code, nameAr: 'دور تدقيق', nameEn: 'Audit role' }),
      201,
    );
    expect(role.after).toMatchObject({ code, nameAr: 'دور تدقيق' });
    const roleId = role.res.body.id as string;
    const ru = await step('roles.update', () =>
      http(app).patch(`/roles/${roleId}`).set(o()).send({ nameAr: 'اسم دور جديد' }),
    );
    expect(ru.before).toEqual({ nameAr: 'دور تدقيق', nameEn: 'Audit role' });
    expect(ru.after).toEqual({ nameAr: 'اسم دور جديد', nameEn: 'Audit role' });
    const perms = await step('roles.permissions_update', () =>
      http(app)
        .put(`/roles/${roleId}/permissions`)
        .set(o())
        .send({ keys: ['stock.view', 'rolls.view'] }),
    );
    expect(perms.after).toMatchObject({
      permissionsAdded: ['rolls.view', 'stock.view'],
      permissionsRemoved: [],
    });
    const perms2 = await step('roles.permissions_update', () =>
      http(app)
        .put(`/roles/${roleId}/permissions`)
        .set(o())
        .send({ keys: ['stock.view', 'prices.view'] }),
    );
    expect(perms2.after).toMatchObject({
      permissionsAdded: ['prices.view'],
      permissionsRemoved: ['rolls.view'],
    });
    const clone = await step(
      'roles.clone',
      () =>
        http(app)
          .post(`/roles/${roleId}/clone`)
          .set(o())
          .send({ code: `${code}_c`, nameAr: 'نسخة', nameEn: 'Copy' }),
      201,
    );
    expect(clone.after).toMatchObject({
      clonedFrom: code,
      permissionKeys: ['prices.view', 'stock.view'],
    });
    const del = await step(
      'roles.delete',
      () => http(app).delete(`/roles/${clone.res.body.id}`).set(o()),
      204,
    );
    expect(del.before).toMatchObject({ code: `${code}_c` });

    // overrides
    const ov = await step(
      'permissions.override_create',
      () =>
        http(app).post(`/users/${userId}/overrides`).set(o()).send({
          permissionKey: 'stock.view',
          effect: 'DENY',
          scopeType: 'FACTORY',
          factoryId: F.F1,
          reason: 'تدقيق',
        }),
      201,
    );
    expect(ov.after).toMatchObject({
      permissionKey: 'stock.view',
      effect: 'DENY',
      factoryId: F.F1,
      reason: 'تدقيق',
    });
    const ovr = await step('permissions.override_revoke', () =>
      http(app).post(`/overrides/${ov.res.body.id}/revoke`).set(o()),
    );
    expect(ovr.before).toMatchObject({ revokedAt: null });
    expect(ovr.after?.revokedAt).toBeTruthy();

    // delegations
    const d = await step(
      'permissions.delegate',
      () =>
        http(app)
          .post('/delegations')
          .set(o())
          .send({
            toUserId: userId,
            permissionKeys: ['orders.close', 'transfers.approve'],
            reason: 'تدقيق',
            validFrom: new Date().toISOString(),
            validTo: new Date(Date.now() + 3600_000).toISOString(),
          }),
      201,
    );
    expect(d.after).toMatchObject({
      fromUserId: adminId,
      toUserId: userId,
      permissionKeys: ['orders.close', 'transfers.approve'],
    });
    const dr = await step('permissions.delegation_revoke', () =>
      http(app).post(`/delegations/${d.res.body.id}/revoke`).set(o()),
    );
    expect(dr.before).toMatchObject({ revokedAt: null });
    expect(dr.after?.revokedAt).toBeTruthy();

    // export (itself audited)
    const ex = await step('audit.export', () =>
      http(app)
        .get('/audit/export')
        .set(o())
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        }),
    );
    expect(ex.res.headers['content-type']).toContain('spreadsheetml');
    expect((ex.res.body as Buffer).subarray(0, 2).toString()).toBe('PK'); // an xlsx is a zip
  });

  it('refuses unsafe user operations', async () => {
    const adminRow = await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } });
    const admin = await makeUser(prisma, { role: 'super_admin' });
    const { auth } = await login(app, admin.username);
    expect((await http(app).post(`/users/${adminRow.id}/deactivate`).set(auth)).body.code).toBe(
      'SUPER_ADMIN_PROTECTED',
    );
    expect(
      (
        await http(app)
          .post(`/users/${admin.id}/roles`)
          .set(auth)
          .send({ roleId: (await prisma.role.findFirstOrThrow()).id, scopeType: 'ALL' })
      ).body.code,
    ).toBe('CANNOT_EDIT_SELF');

    const adminRole = await prisma.role.findUniqueOrThrow({ where: { code: 'super_admin' } });
    expect(
      (await http(app).put(`/roles/${adminRole.id}/permissions`).set(auth).send({ keys: [] })).body
        .code,
    ).toBe('ADMIN_ROLE_LOCKED');
    expect((await http(app).delete(`/roles/${adminRole.id}`).set(auth)).body.code).toBe(
      'SYSTEM_ROLE',
    );
    const storekeeper = await prisma.role.findUniqueOrThrow({ where: { code: 'storekeeper' } });
    expect((await http(app).delete(`/roles/${storekeeper.id}`).set(auth)).status).toBe(403); // system role
    const inUse = await http(app)
      .post('/roles')
      .set(auth)
      .send({ code: `inuse_${Date.now()}`, nameAr: 'مستخدم', nameEn: 'In use' })
      .expect(201);
    const u = await makeUser(prisma);
    await http(app)
      .post(`/users/${u.id}/roles`)
      .set(auth)
      .send({ roleId: inUse.body.id, scopeType: 'ALL' })
      .expect(201);
    expect((await http(app).delete(`/roles/${inUse.body.id}`).set(auth)).body.code).toBe(
      'ROLE_IN_USE',
    );
    await http(app)
      .patch(`/roles/${inUse.body.id}`)
      .set(auth)
      .send({ isActive: false })
      .expect(200); // deactivating is fine
  });

  it('records failures: an error inside a handler leaves a FAILED row', async () => {
    const where = { result: 'FAILED' as const, entityId: 'POST /users/:id/deactivate' };
    const before = await prisma.auditLog.count({ where });
    await http(app)
      .post('/users/00000000-0000-4000-8000-000000000000/deactivate')
      .set(sysadmin.auth)
      .expect(404);
    expect(await prisma.auditLog.count({ where })).toBe(before + 1);
    const row = await prisma.auditLog.findFirstOrThrow({ where, orderBy: { id: 'desc' } });
    expect(row).toMatchObject({ action: 'users.manage', userId: adminId, entityType: 'endpoint' });
    expect(row.reason).toContain('404');
  });

  it('never stores passwords, hashes or tokens', async () => {
    const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log
      WHERE before::text ~* '(argon2|passwordHash|refresh_token|refreshTokenHash|Temp#Secret99|Demo@1234|Brand#New123)'
         OR after::text  ~* '(argon2|passwordHash|refresh_token|refreshTokenHash|Temp#Secret99|Demo@1234|Brand#New123)'`;
    expect(n).toBe(0);
  });

  it('lists with filters and cursor pagination, newest first; reads one row with before/after', async () => {
    const page1 = await http(app).get('/audit?limit=5').set(sysadmin.auth).expect(200);
    expect(page1.body.items).toHaveLength(5);
    expect(page1.body.nextCursor).toBeTruthy();
    expect(page1.body.items[0].before).toBeUndefined(); // list rows are light
    const page2 = await http(app)
      .get(`/audit?limit=5&cursor=${page1.body.nextCursor}`)
      .set(sysadmin.auth)
      .expect(200);
    const ids = [...page1.body.items, ...page2.body.items].map((r: { id: string }) => BigInt(r.id));
    expect(ids).toEqual([...ids].sort((a, b) => (a < b ? 1 : -1)));
    expect(new Set(ids).size).toBe(10);

    const only = await http(app)
      .get('/audit?action=users.update&result=SUCCESS')
      .set(sysadmin.auth)
      .expect(200);
    expect(only.body.items.length).toBeGreaterThan(0);
    expect(only.body.items.every((r: { action: string }) => r.action === 'users.update')).toBe(
      true,
    );

    const one = await http(app)
      .get(`/audit/${only.body.items[0].id}`)
      .set(sysadmin.auth)
      .expect(200);
    expect(one.body.before).toBeDefined();
    expect(one.body.hash).toMatch(/^[0-9a-f]{64}$/);
    await http(app).get('/audit?from=not-a-date').set(sysadmin.auth).expect(400);
  });

  it('export needs export.excel on top of audit.view', async () => {
    const { auth } = await login(app, 'acct'); // accountant has both
    await http(app).get('/audit/export').set(auth).expect(200);
    const viewer = await prisma.role.create({
      data: {
        code: `viewer_${Date.now()}`,
        nameAr: 'مشاهد',
        nameEn: 'Viewer',
        rolePermissions: { create: [{ permissionKey: 'audit.view' }] },
      },
    });
    const u = await makeUser(prisma);
    await prisma.userRole.create({ data: { userId: u.id, roleId: viewer.id, scopeType: 'ALL' } });
    const v = await login(app, u.username);
    await http(app).get('/audit').set(v.auth).expect(200);
    await http(app).get('/audit/export').set(v.auth).expect(403);
  });

  it('verify is super-admin only', async () => {
    const { auth } = await login(app, 'acct');
    await http(app).post('/audit/verify').set(auth).expect(403);
  });

  it('keeps one linear hash chain under concurrent writes, and verify finds a tampered row', async () => {
    // 15 parallel requests that each write an audit row
    await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        http(app)
          .post('/auth/login')
          .send({ username: `ghost_${i}`, password: 'x-x-x-x-x' }),
      ),
    );
    const ok = await http(app).post('/audit/verify').set(sysadmin.auth).expect(200);
    expect(ok.body).toMatchObject({ ok: true });
    expect(ok.body.checked).toBeGreaterThan(40);
    expect(ok.body.firstBrokenId).toBeUndefined();

    // append a row with a wrong hash straight through SQL (INSERT is allowed, UPDATE is not)
    const [{ id }] = await prisma.$queryRaw<{ id: bigint }[]>`
      INSERT INTO audit_log (occurred_at, action, entity_type, result, via_delegation, prev_hash, hash)
      VALUES (now(), 'tampered', 'x', 'SUCCESS', false, (SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1), 'bad')
      RETURNING id`;
    const broken = await http(app).post('/audit/verify').set(sysadmin.auth).expect(200);
    expect(broken.body).toMatchObject({ ok: false, firstBrokenId: id.toString() });
    tamperedId = id;

    // and the ledger itself refuses edits
    await expect(
      prisma.$executeRaw`UPDATE audit_log SET reason = 'x' WHERE id = ${id}`,
    ).rejects.toThrow(/append-only/);
  });

  describe('0.5 checkpoints: /audit/verify does not walk the whole table', () => {
    // A previous test (deliberately, permanently - audit_log is append-only) left one tampered row
    // in the chain. These tests are about the checkpoint MECHANISM, not re-discovering that known
    // break, so each anchors its own fresh checkpoint at the table's current (good) tail first.
    const checkpointAtTail = async () => {
      const tail = await prisma.auditLog.findFirst({ orderBy: { id: 'desc' } });
      await prisma.auditCheckpoint.create({
        data: { lastId: tail!.id, lastHash: tail!.hash, rowsChecked: 0 },
      });
    };

    it('a second call only checks the rows written since the last checkpoint', async () => {
      await checkpointAtTail();
      const before = await prisma.auditCheckpoint.count();
      await http(app).post('/auth/login').send({ username: 'nope_nope', password: 'x' }); // one more row
      const res = await http(app).post('/audit/verify').set(sysadmin.auth).expect(200);
      expect(res.body).toMatchObject({ ok: true });
      expect(res.body.checked).toBeLessThan(5); // not the whole table again
      expect(await prisma.auditCheckpoint.count()).toBe(before + 1);
    });

    it('?from=&to= checks just that range without moving the checkpoint', async () => {
      const before = await prisma.auditCheckpoint.count();
      const rows = await prisma.auditLog.findMany({ orderBy: { id: 'asc' }, take: 3 });
      const res = await http(app)
        .post('/audit/verify')
        .query({ from: rows[0].id.toString(), to: rows[rows.length - 1].id.toString() })
        .set(sysadmin.auth)
        .expect(200);
      expect(res.body).toMatchObject({ ok: true });
      expect(await prisma.auditCheckpoint.count()).toBe(before); // unchanged
    });

    it('?full=true runs as a background job: it returns a job id, which later reports the result', async () => {
      const res = await http(app)
        .post('/audit/verify')
        .query({ full: 'true' })
        .set(sysadmin.auth)
        .expect(200);
      expect(res.body.queued).toBe(true);
      expect(res.body.jobId).toBeTruthy();
      let status: { state: string; result?: { ok: boolean; firstBrokenId?: string } } = {
        state: 'unknown',
      };
      for (let i = 0; i < 50 && status.state !== 'completed'; i++) {
        await new Promise((r) => setTimeout(r, 100));
        status = (
          await http(app).get(`/audit/verify/jobs/${res.body.jobId}`).set(sysadmin.auth).expect(200)
        ).body;
      }
      expect(status.state).toBe('completed');
      // A full check walks from the very start, so it finds the permanently tampered row from
      // the earlier test (that's what "full, not just since the checkpoint" means).
      expect(status.result).toMatchObject({ ok: false, firstBrokenId: tamperedId.toString() });
    }, 15_000);

    it('stays under a second on a table with a million old rows when the checkpoint is recent', async () => {
      const tail = await prisma.auditLog.findFirst({ orderBy: { id: 'desc' } });
      const fakeHash = `bulk-${Date.now()}`;
      // A million rows nobody will ever re-verify: they sit entirely before the checkpoint below.
      // audit_log is append-only (no UPDATE after insert), so the last row's hash is set in the
      // same INSERT, not patched afterwards.
      await prisma.$executeRawUnsafe(
        `INSERT INTO audit_log (occurred_at, action, entity_type, result, via_delegation, prev_hash, hash)
         SELECT now(), 'bulk', 'x', 'SUCCESS', false,
                CASE WHEN g = 1 THEN $1 ELSE 'bulk-' || (g - 1) END,
                CASE WHEN g = 1000000 THEN $2 ELSE 'bulk-' || g END
         FROM generate_series(1, 1000000) AS g`,
        tail!.hash,
        fakeHash,
      );
      const lastId = (await prisma.auditLog.findFirst({ orderBy: { id: 'desc' } }))!.id;
      await prisma.auditCheckpoint.create({
        data: { lastId, lastHash: fakeHash, rowsChecked: 1_000_000 },
      });

      await http(app).post('/auth/login').send({ username: 'ghost_perf', password: 'x' }); // one real row after the bulk

      const start = Date.now();
      const res = await http(app).post('/audit/verify').set(sysadmin.auth).expect(200);
      expect(Date.now() - start).toBeLessThan(1000);
      expect(res.body).toMatchObject({ ok: true });
      expect(res.body.checked).toBeLessThan(5);
    }, 30_000);
  });
});
