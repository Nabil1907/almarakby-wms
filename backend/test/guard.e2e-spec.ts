import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createApp, factoryIds, http, login, makeUser, sleep } from './helpers';

describe('permission guard (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let sysadmin: Awaited<ReturnType<typeof login>>;
  let F: Awaited<ReturnType<typeof factoryIds>>;

  beforeAll(async () => {
    app = await createApp();
    sysadmin = await login(app, 'admin');
    F = await factoryIds(prisma);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('401 without a token', async () => {
    await http(app).get('/users').expect(401);
  });

  it('403 without the key, 200 with it', async () => {
    const gamal = await login(app, 'gamal');
    const res = await http(app).get('/users').set(gamal.auth).expect(403);
    expect(res.body).toEqual({
      code: 'FORBIDDEN',
      message: 'مش مسموح لك تعمل العملية دي',
      messageAr: 'مش مسموح لك تعمل العملية دي',
      messageEn: 'You are not allowed to do this',
    });
    await http(app).get('/users').set(sysadmin.auth).expect(200);
  });

  it('403 for the wrong factory, and the 403 writes a DENIED audit row', async () => {
    const u = await makeUser(prisma, { role: 'warehouse_manager', factoryCode: 'F1' });
    const { auth } = await login(app, u.username);
    await http(app).get(`/rbac/_demo-factory/${F.F1}`).set(auth).expect(200);
    await http(app).get(`/rbac/_demo-factory/${F.F2}`).set(auth).expect(403);
    const rows = await prisma.auditLog.findMany({ where: { userId: u.id, result: 'DENIED' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'stock.view',
      entityType: 'endpoint',
      factoryId: F.F2,
      viaDelegation: false,
    });
    expect(rows[0].requestId).toBeTruthy();
  });

  it('a DENY override removes a key the role grants, and revoking it restores it', async () => {
    const u = await makeUser(prisma, { role: 'warehouse_manager', factoryCode: 'F1' });
    const { auth } = await login(app, u.username);
    await http(app).get(`/rbac/_demo-factory/${F.F1}`).set(auth).expect(200);

    const created = await http(app)
      .post(`/users/${u.id}/overrides`)
      .set(sysadmin.auth)
      .send({
        permissionKey: 'stock.view',
        effect: 'DENY',
        scopeType: 'FACTORY',
        factoryId: F.F1,
        reason: 'اختبار',
      })
      .expect(201);
    expect(created.body.status).toBe('active');
    await http(app).get(`/rbac/_demo-factory/${F.F1}`).set(auth).expect(403);

    await http(app).post(`/overrides/${created.body.id}/revoke`).set(sysadmin.auth).expect(200);
    await http(app).get(`/rbac/_demo-factory/${F.F1}`).set(auth).expect(200);
    const row = await prisma.userPermissionOverride.findUniqueOrThrow({
      where: { id: created.body.id },
    });
    expect(row.revokedAt).not.toBeNull(); // never deleted
  });

  it('a role change takes effect immediately, without a new login', async () => {
    const role = await http(app)
      .post('/roles')
      .set(sysadmin.auth)
      .send({ code: `tmp_${Date.now()}`, nameAr: 'دور تجريبي', nameEn: 'Temp role' })
      .expect(201);
    await http(app)
      .put(`/roles/${role.body.id}/permissions`)
      .set(sysadmin.auth)
      .send({ keys: ['stock.view'] })
      .expect(200);
    const u = await makeUser(prisma);
    await http(app)
      .post(`/users/${u.id}/roles`)
      .set(sysadmin.auth)
      .send({ roleId: role.body.id, scopeType: 'ALL' })
      .expect(201);
    const { auth } = await login(app, u.username);
    await http(app).get('/rbac/_demo-price').set(auth).expect(200);

    await http(app)
      .put(`/roles/${role.body.id}/permissions`)
      .set(sysadmin.auth)
      .send({ keys: [] })
      .expect(200);
    await http(app).get('/rbac/_demo-price').set(auth).expect(403);
  });

  it('a delegation starts and ends on time, flags the audit row, and needs no restart', async () => {
    const u = await makeUser(prisma, { role: 'purchasing_sales' });
    const { auth } = await login(app, u.username);
    await http(app).get('/rbac/_demo-approve').set(auth).expect(403);

    const now = Date.now();
    await http(app)
      .post('/delegations')
      .set(sysadmin.auth)
      .send({
        toUserId: u.id,
        permissionKeys: ['orders.close'],
        reason: 'سفر',
        validFrom: new Date(now - 1000).toISOString(),
        validTo: new Date(now + 2500).toISOString(),
      })
      .expect(201);

    const ok = await http(app).get('/rbac/_demo-approve').set(auth).expect(200);
    expect(ok.body.viaDelegation).toBe(true);
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { userId: u.id, action: 'orders.close', result: 'SUCCESS' },
    });
    expect(row.viaDelegation).toBe(true);

    const mine = await http(app).get('/me/permissions').set(auth).expect(200);
    expect(mine.body.find((p: { key: string }) => p.key === 'orders.close')).toMatchObject({
      viaDelegation: true,
    });

    await sleep(3000);
    await http(app).get('/rbac/_demo-approve').set(auth).expect(403);
  });

  it('cannot grant what you do not hold, cannot edit your own overrides, cannot delegate what you lack', async () => {
    const mgr = await makeUser(prisma, { role: 'storekeeper', factoryCode: 'F1' });
    // give the storekeeper the right to grant permissions, nothing else
    const grantRole = await prisma.role.create({
      data: {
        code: `grant_${Date.now()}`,
        nameAr: 'منح',
        nameEn: 'Grant',
        rolePermissions: { create: [{ permissionKey: 'permissions.grant' }] },
      },
    });
    await prisma.userRole.create({
      data: { userId: mgr.id, roleId: grantRole.id, scopeType: 'ALL' },
    });
    const { auth } = await login(app, mgr.username);
    const other = await makeUser(prisma);

    const grant = (key: string) =>
      http(app)
        .post(`/users/${other.id}/overrides`)
        .set(auth)
        .send({ permissionKey: key, effect: 'ALLOW', scopeType: 'ALL', reason: 'اختبار' });
    expect((await grant('orders.close')).status).toBe(403);
    expect((await grant('orders.close')).body.code).toBe('CANNOT_GRANT_UNHELD');
    expect((await grant('stock.view')).status).toBe(403); // holds it only for F1, asks for ALL

    const self = await http(app)
      .post(`/users/${mgr.id}/overrides`)
      .set(auth)
      .send({ permissionKey: 'stock.view', effect: 'DENY', scopeType: 'ALL', reason: 'اختبار' });
    expect(self.status).toBe(403);
    expect(self.body.code).toBe('CANNOT_EDIT_SELF');

    const del = await http(app)
      .post('/delegations')
      .set(auth)
      .send({
        toUserId: other.id,
        permissionKeys: ['orders.close'],
        reason: 'اختبار',
        validFrom: new Date().toISOString(),
        validTo: new Date(Date.now() + 60_000).toISOString(),
      });
    expect(del.status).toBe(403);
  });

  it('a super admin cannot be denied or have permissions overridden', async () => {
    const o = await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } });
    const admin = await makeUser(prisma, { role: 'super_admin' });
    const { auth } = await login(app, admin.username);
    const res = await http(app)
      .post(`/users/${o.id}/overrides`)
      .set(auth)
      .send({ permissionKey: 'stock.view', effect: 'DENY', scopeType: 'ALL', reason: 'اختبار' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('SUPER_ADMIN_PROTECTED');
  });
});
