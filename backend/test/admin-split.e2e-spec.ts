import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { TECHNICAL_KEYS } from '../src/common/permissions';
import { createApp, factoryIds, http, login, rndEn, rndName, type LoggedIn } from './helpers';

/** The owner runs the business; the system admin sets the system up. */
describe('the owner has no administration, the system admin has all of it', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let owner: LoggedIn;
  let admin: LoggedIn;
  const id = '00000000-0000-4000-8000-000000000000';

  beforeAll(async () => {
    app = await createApp();
    owner = await login(app, 'owner');
    admin = await login(app, 'admin');
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const TECHNICAL: ['get' | 'post' | 'patch' | 'put', string, object][] = [
    ['get', '/users', {}],
    ['post', '/users', {}],
    ['get', `/users/${id}`, {}],
    ['post', `/users/${id}/reset-password`, {}],
    ['get', '/roles', {}],
    ['post', '/roles', {}],
    ['get', `/users/${id}/effective-permissions`, {}],
    ['get', '/delegations/candidates', {}],
    ['get', '/audit', {}],
    ['post', '/audit/verify', {}],
    ['get', '/settings', {}],
    ['put', '/settings', {}],
    ['post', '/currencies', {}],
    ['post', '/factories', {}],
    ['patch', `/factories/${id}`, {}],
    ['post', '/warehouses', {}],
    ['patch', `/warehouses/${id}`, {}],
    ['get', '/import/jobs', {}],
    ['get', '/import/items/template', {}],
    ['get', '/import/customers/template', {}],
    ['get', '/import/item_warehouse_settings/template', {}],
    ['post', '/units', {}],
    ['post', '/categories', {}],
    ['post', '/item-bases', {}],
    ['get', '/designs', {}],
    ['post', '/stock/integrity/check', {}],
  ];

  it.each(TECHNICAL)('refuses the owner: %s %s', async (method, path, body) => {
    const res = await http(app)[method](path).set(owner.auth).send(body);
    expect(res.status).toBe(403);
  });

  it('refuses the owner a new shelf, which is part of the warehouse setup', async () => {
    const wh = await prisma.warehouse.findFirstOrThrow();
    await http(app)
      .post('/locations')
      .set(owner.auth)
      .send({ warehouseId: wh.id, code: 'ZZ-9', nameAr: rndName(), nameEn: rndEn() })
      .expect(403);
  });

  it.each([
    '/me',
    '/me/permissions',
    '/me/tasks',
    '/structure/tree',
    '/categories',
    '/units',
    '/colors',
    '/currencies',
    '/items',
    '/customers',
    '/suppliers',
    '/workshops',
    '/stock',
    '/stock/summary',
    '/rolls',
    '/receipts',
    '/pricing/receipts?state=waiting',
    '/transfers',
    '/admin/prices',
    '/orders',
    '/series',
    '/invoices',
    '/finished/receipts',
    '/finished/issues',
    '/customer-fabric-orders',
    '/fabric-issues',
    '/cutting-returns',
    '/supplier-returns',
    '/reclassifications',
    '/stock/unclassified',
    '/moves',
    '/approvals/rules',
    '/production/stages',
    '/production/workstations',
    '/production/workers',
    '/production/supervisors',
  ])('answers the owner: GET %s', async (path) => {
    const res = await http(app).get(path).set(owner.auth);
    expect([path, res.status]).toEqual([path, 200]);
  });

  it('gives the owner every business permission, company-wide, and no technical one', async () => {
    const me = await http(app).get('/me').set(owner.auth).expect(200);
    expect(me.body.isSuperAdmin).toBe(false);
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: 'owner' },
      include: { rolePermissions: true },
    });
    const keys = role.rolePermissions.map((p) => p.permissionKey);
    for (const key of TECHNICAL_KEYS) expect(keys).not.toContain(key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'prices.view',
        'prices.set',
        'receipts.price',
        'transfers.approve',
        'transfers.decide_diff',
        'finished.reverse',
        'invoices.cancel',
        'fabric.issue.approve',
        'supplier_returns.approve',
        'stock.opening_balance.post',
        'parties.manage',
      ]),
    );
  });

  it('lets the admin create a factory with its series start, a warehouse, and a user with a role', async () => {
    // Everything the "new factory" form sends, in one request.
    const factory = await http(app)
      .post('/factories')
      .set(admin.auth)
      .send({
        code: 'F9',
        nameAr: rndName(),
        nameEn: rndEn(),
        addressAr: '',
        phone: '',
        printHeaderAr: '',
        seriesPrefix: 'Z',
        seriesNextNo: 570,
      })
      .expect(201);
    expect(factory.body).toMatchObject({ seriesPrefix: 'Z', seriesNextNo: 570 });
    await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({
        factoryId: factory.body.id,
        code: 'WH-9',
        nameAr: rndName(),
        nameEn: rndEn(),
        kind: 'FABRIC',
      })
      .expect(201);
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'storekeeper' } });
    const user = await http(app).post('/users').set(admin.auth).send({
      username: 'split_keeper',
      fullNameAr: rndName(),
      fullNameEn: rndEn(),
      temporaryPassword: 'First@Pass1',
    });
    expect(user.status).toBe(201);
    await http(app)
      .post(`/users/${user.body.id}/roles`)
      .set(admin.auth)
      .send({ roleId: role.id, scopeType: 'FACTORY', factoryId: factory.body.id })
      .expect(201);
    expect(Object.keys(await factoryIds(prisma))).toContain('F9');
  });

  it('keeps the System Admin role locked, while the owner role can be adjusted by the admin', async () => {
    const roles = await prisma.role.findMany({
      where: { code: { in: ['super_admin', 'owner'] } },
      include: { rolePermissions: true },
    });
    const of = (code: string) => roles.find((r) => r.code === code)!;
    const locked = await http(app)
      .put(`/roles/${of('super_admin').id}/permissions`)
      .set(admin.auth)
      .send({ keys: [] })
      .expect(403);
    expect(locked.body.code).toBe('ADMIN_ROLE_LOCKED');
    await http(app)
      .put(`/roles/${of('owner').id}/permissions`)
      .set(admin.auth)
      .send({ keys: of('owner').rolePermissions.map((p) => p.permissionKey) })
      .expect(200);
  });
});
