import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createApp, http, login, rndName, rndEn } from './helpers';

describe('parties, currencies, settings (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let owner: Awaited<ReturnType<typeof login>>;
  let admin: Awaited<ReturnType<typeof login>>;
  let keeper: Awaited<ReturnType<typeof login>>;

  beforeAll(async () => {
    app = await createApp();
    owner = await login(app, 'owner');
    admin = await login(app, 'admin');
    keeper = await login(app, 'keeper1');
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('reading is open to any logged-in user; writing needs parties.manage', async () => {
    await http(app).get('/customers').set(keeper.auth).expect(200);
    await http(app)
      .post('/customers')
      .set(keeper.auth)
      .send({ nameAr: rndName('عميل'), nameEn: rndEn(), type: 'RETAIL' })
      .expect(403);
  });

  it('phones are stored normalised and bad ones are rejected', async () => {
    const tail = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
    const ok = await http(app)
      .post('/customers')
      .set(owner.auth)
      .send({
        nameAr: rndName('عميل'),
        nameEn: rndEn(),
        type: 'RETAIL',
        phone: `+20 10 ${tail.slice(0, 4)} ${tail.slice(4)}`,
      })
      .expect(201);
    expect(ok.body.phone).toBe(`010${tail}`);
    await http(app)
      .post('/customers')
      .set(owner.auth)
      .send({ nameAr: rndName('عميل'), nameEn: rndEn(), type: 'RETAIL', phone: '12' })
      .expect(400);
  });

  it('a possible duplicate (same normalised name) is returned, and force saves anyway', async () => {
    const name = rndName('محل الفجر');
    await http(app)
      .post('/customers')
      .set(owner.auth)
      .send({ nameAr: name, type: 'WHOLESALE' })
      .expect(201);
    const dup = await http(app)
      .post('/customers')
      .set(owner.auth)
      .send({ nameAr: name.replace('ا', 'أ'), type: 'WHOLESALE' })
      .expect(409);
    expect(dup.body.code).toBe('POSSIBLE_DUPLICATE');
    expect(dup.body.details.duplicates[0].nameAr).toBe(name);
    await http(app)
      .post('/customers')
      .set(owner.auth)
      .send({ nameAr: name, type: 'WHOLESALE', force: true })
      .expect(201);
  });

  it('the list searches with the Arabic normaliser and filters by active', async () => {
    const name = `ورشة المدرسة ${Date.now()}`;
    const w = (
      await http(app).post('/workshops').set(owner.auth).send({ nameAr: name }).expect(201)
    ).body;
    const found = await http(app)
      .get('/workshops')
      .query({ q: 'مدرسه' })
      .set(owner.auth)
      .expect(200);
    expect(found.body.items.map((x: { id: string }) => x.id)).toContain(w.id);
    await http(app).post(`/workshops/${w.id}/deactivate`).set(owner.auth).expect(200);
    const hidden = await http(app)
      .get('/workshops')
      .query({ q: 'مدرسه' })
      .set(owner.auth)
      .expect(200);
    expect(hidden.body.items.map((x: { id: string }) => x.id)).not.toContain(w.id);
    const all = await http(app)
      .get('/workshops')
      .query({ q: 'مدرسه', active: 'all' })
      .set(owner.auth)
      .expect(200);
    expect(all.body.items.map((x: { id: string }) => x.id)).toContain(w.id);
  });

  it('a customer with hasCustomerFabric gets the next free fabric code, growing past 99; a second assign is rejected', async () => {
    const before = await prisma.customer.findMany({
      where: { code: { not: null } },
      select: { code: true },
    });
    const maxBefore = before.reduce((m, r) => Math.max(m, Number(r.code)), 0);
    const a = (
      await http(app)
        .post('/customers')
        .set(owner.auth)
        .send({ nameAr: rndName('عميل قماش'), type: 'WHOLESALE', hasCustomerFabric: true })
        .expect(201)
    ).body;
    expect(a.code).toBe(String(maxBefore + 1).padStart(2, '0'));
    const plain = (
      await http(app)
        .post('/customers')
        .set(owner.auth)
        .send({ nameAr: rndName('عميل بدون قماش'), type: 'WHOLESALE' })
        .expect(201)
    ).body;
    expect(plain.code).toBeNull();
    const assigned = (
      await http(app).post(`/customers/${plain.id}/fabric-code`).set(owner.auth).expect(200)
    ).body;
    expect(assigned.code).toBe(String(maxBefore + 2).padStart(2, '0'));
    const dup = await http(app)
      .post(`/customers/${plain.id}/fabric-code`)
      .set(owner.auth)
      .expect(409);
    expect(dup.body.code).toBe('ALREADY_HAS_CODE');
  });

  it('a supplier needs an active currency', async () => {
    await http(app)
      .post('/suppliers')
      .set(owner.auth)
      .send({ nameAr: rndName('مورد'), nameEn: rndEn(), currencyCode: 'XXX' })
      .expect(400);
  });

  it('changing a currency rate adds a history row; EGP is fixed', async () => {
    const before = await prisma.currencyRateHistory.count({ where: { currencyCode: 'TRY' } });
    await http(app)
      .patch('/currencies/TRY')
      .set(admin.auth)
      .send({ defaultRate: '1.6' })
      .expect(200);
    expect(await prisma.currencyRateHistory.count({ where: { currencyCode: 'TRY' } })).toBe(
      before + 1,
    );
    const hist = await http(app).get('/currencies/TRY/history').set(admin.auth).expect(200);
    expect(hist.body[0].rate).toBe('1.6');
    await http(app).patch('/currencies/EGP').set(admin.auth).send({ defaultRate: '2' }).expect(409);
    await http(app).post('/currencies/EGP/deactivate').set(admin.auth).expect(409);
    await http(app)
      .patch('/currencies/TRY')
      .set(keeper.auth)
      .send({ defaultRate: '9' })
      .expect(403);
  });

  it('settings are typed and validated', async () => {
    await http(app)
      .put('/settings')
      .set(admin.auth)
      .send({ 'notifications.dailySummaryTime': '25:00' })
      .expect(400);
    const res = await http(app)
      .put('/settings')
      .set(admin.auth)
      .send({ 'notifications.dailySummaryTime': '21:30', 'approvals.escalateAfterHours': 12 })
      .expect(200);
    expect(res.body).toMatchObject({
      'notifications.dailySummaryTime': '21:30',
      'approvals.escalateAfterHours': 12,
      'numbering.resetYearly': true,
    });
    await http(app)
      .put('/settings')
      .set(admin.auth)
      .send({ 'numbering.resetYearly': false })
      .expect(400); // read-only
  });
});
