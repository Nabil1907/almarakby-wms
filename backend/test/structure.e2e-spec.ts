import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createApp, factoryIds, http, login, markItemUsed, rndName, rndEn } from './helpers';

describe('structure (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let admin: Awaited<ReturnType<typeof login>>;
  let gamal: Awaited<ReturnType<typeof login>>;
  let F: Awaited<ReturnType<typeof factoryIds>>;

  beforeAll(async () => {
    app = await createApp();
    admin = await login(app, 'admin');
    gamal = await login(app, 'gamal');
    F = await factoryIds(prisma);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('the owner adds a warehouse to F2 and a location under it; both are audited', async () => {
    const code = `T${Date.now().toString().slice(-7)}`;
    const wh = await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({ factoryId: F.F2, code, nameAr: rndName('مخزن'), nameEn: rndEn(), kind: 'ACCESSORY' })
      .expect(201);
    const loc = await http(app)
      .post('/locations')
      .set(admin.auth)
      .send({ warehouseId: wh.body.id, code: 'x-1', nameAr: 'درج 1', nameEn: 'Drawer 1' })
      .expect(201);
    expect(loc.body.code).toBe('X-1'); // codes are upper case

    const rows = await prisma.auditLog.findMany({
      where: { entityId: { in: [wh.body.id, loc.body.id] }, result: 'SUCCESS' },
      orderBy: { id: 'asc' },
    });
    expect(rows.map((r) => r.entityType)).toEqual(['Warehouse', 'Location']);
    expect(rows[0]).toMatchObject({ before: null, factoryId: F.F2 });
    expect(rows[0].after).toMatchObject({ code, kind: 'ACCESSORY' });
  });

  it('only a super admin creates factories', async () => {
    await http(app)
      .post('/factories')
      .set(gamal.auth)
      .send({ code: 'F9', nameAr: 'مصنع', nameEn: 'Factory 9' })
      .expect(403);
  });

  it('gamal sees only F1 in the tree; the owner sees both', async () => {
    const g = await http(app).get('/structure/tree').set(gamal.auth).expect(200);
    expect(g.body.factories.map((f: { code: string }) => f.code)).toEqual(['F1']);
    const o = await http(app).get('/structure/tree').set(admin.auth).expect(200);
    expect(o.body.factories.map((f: { code: string }) => f.code)).toEqual(
      expect.arrayContaining(['F1', 'F2']),
    );
  });

  it('gamal manages locations in F1 but gets 403 for F2 (and cannot manage warehouses)', async () => {
    const wh = (code: string) => prisma.warehouse.findUniqueOrThrow({ where: { code } });
    const f1 = await wh('F1-FAB');
    const f2 = await wh('F2-FAB');
    const code = `G${Date.now().toString().slice(-6)}`;
    await http(app)
      .post('/locations')
      .set(gamal.auth)
      .send({ warehouseId: f1.id, code, nameAr: 'رف جديد', nameEn: 'New shelf' })
      .expect(201);
    await http(app)
      .post('/locations')
      .set(gamal.auth)
      .send({ warehouseId: f2.id, code, nameAr: 'رف جديد', nameEn: 'New shelf' })
      .expect(403);
    await http(app)
      .post('/warehouses')
      .set(gamal.auth)
      .send({ factoryId: F.F1, code: 'ZZ1', nameAr: 'مخزن', nameEn: 'Store', kind: 'FABRIC' })
      .expect(403);
  });

  it('a used warehouse keeps its kind and factory (409) and is unchanged', async () => {
    const w = await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({
        factoryId: F.F1,
        code: `U${Date.now().toString().slice(-7)}`,
        nameAr: rndName('مخزن'),
        nameEn: rndEn(),
        kind: 'FABRIC',
      })
      .expect(201);
    const item = await prisma.item.findFirstOrThrow();
    await markItemUsed(prisma, item.id, w.body.id);
    const res = await http(app)
      .patch(`/warehouses/${w.body.id}`)
      .set(admin.auth)
      .send({ kind: 'WIP' })
      .expect(409);
    expect(res.body.code).toBe('FIELD_LOCKED');
    expect(res.body.message).toMatch(/مستخدم/);
    expect((await prisma.warehouse.findUniqueOrThrow({ where: { id: w.body.id } })).kind).toBe(
      'FABRIC',
    );
    // The name is not locked.
    await http(app)
      .patch(`/warehouses/${w.body.id}`)
      .set(admin.auth)
      .send({ nameAr: 'اسم جديد' })
      .expect(200);
  });

  it('a factory with active warehouses cannot be deactivated', async () => {
    const res = await http(app).post(`/factories/${F.F1}/deactivate`).set(admin.auth).expect(409);
    expect(res.body.code).toBe('FACTORY_HAS_ACTIVE_WAREHOUSES');
  });
});
