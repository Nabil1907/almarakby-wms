import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createApp, http, login, makeUser } from './helpers';

/** The design registry (Sprint 5, 0b.4): POST /designs/resolve, search, and the metersPerKg edit used by weight-based receiving. */
describe('designs (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let admin: Awaited<ReturnType<typeof login>>;

  beforeAll(async () => {
    app = await createApp();
    admin = await login(app, 'admin');
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('resolve normalises the supplier number (trim, upper case, no spaces/dashes) and is idempotent', async () => {
    const tag = randomUUID().slice(0, 6).toUpperCase();
    const a = (
      await http(app)
        .post('/designs/resolve')
        .set(admin.auth)
        .send({ supplierDesignNo: `  s8-${tag} /000123 ` })
        .expect(201)
    ).body;
    const b = (
      await http(app)
        .post('/designs/resolve')
        .set(admin.auth)
        .send({ supplierDesignNo: `S8${tag}/000123` })
        .expect(201)
    ).body;
    expect(b.id).toBe(a.id);
    expect(a.supplierDesignNo).toBe(`S8${tag}/000123`);
  });

  it('a new design gets the next serial number, growing past earlier ones', async () => {
    const before = await prisma.design.aggregate({ _max: { serialNo: true } });
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const created = (
      await http(app)
        .post('/designs/resolve')
        .set(admin.auth)
        .send({ supplierDesignNo: tag })
        .expect(201)
    ).body;
    expect(created.serialNo).toBe((before._max.serialNo ?? 0) + 1);
  });

  it('search finds a design by its (normalised) supplier number or by serial number', async () => {
    const tag = `FIND-${randomUUID().slice(0, 6).toUpperCase()}`;
    const created = (
      await http(app)
        .post('/designs/resolve')
        .set(admin.auth)
        .send({ supplierDesignNo: tag })
        .expect(201)
    ).body;
    const bySupplierNo = await http(app)
      .get('/designs')
      .query({ q: tag.toLowerCase() })
      .set(admin.auth)
      .expect(200);
    expect(bySupplierNo.body.items.map((d: { id: string }) => d.id)).toContain(created.id);
    const bySerial = await http(app)
      .get('/designs')
      .query({ q: String(created.serialNo) })
      .set(admin.auth)
      .expect(200);
    expect(bySerial.body.items.map((d: { id: string }) => d.id)).toContain(created.id);
  });

  it('metersPerKg is editable and shows the usage count of items on this design', async () => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const design = (
      await http(app)
        .post('/designs/resolve')
        .set(admin.auth)
        .send({ supplierDesignNo: tag })
        .expect(201)
    ).body;
    const before = await http(app).get(`/designs/${design.id}`).set(admin.auth).expect(200);
    expect(before.body.itemsUsing).toBe(0);
    expect(before.body.metersPerKg).toBeNull();

    const updated = await http(app)
      .patch(`/designs/${design.id}`)
      .set(admin.auth)
      .send({ metersPerKg: '2.5' })
      .expect(200);
    expect(updated.body.metersPerKg).toBe('2.5');

    const cleared = await http(app)
      .patch(`/designs/${design.id}`)
      .set(admin.auth)
      .send({ metersPerKg: '' })
      .expect(200);
    expect(cleared.body.metersPerKg).toBeNull();
  });

  it('needs items.manage; a plain custodian is refused', async () => {
    const custodian = await makeUser(prisma, { role: 'warehouse_manager', factoryCode: 'F1' });
    const { auth } = await login(app, custodian.username);
    await http(app)
      .post('/designs/resolve')
      .set(auth)
      .send({ supplierDesignNo: randomUUID() })
      .expect(403);
    await http(app).get('/designs').set(auth).expect(403);
  });
});
