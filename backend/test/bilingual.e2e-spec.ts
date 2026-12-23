import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PRISMA_ENUMS } from '../src/common/enums';
import {
  createApp,
  factoryIds,
  http,
  login,
  makeUser,
  rndBaseCode,
  rndEn,
  rndName,
} from './helpers';

const hasBoth = (o: Record<string, unknown>, ar = 'nameAr', en = 'nameEn') => {
  expect(typeof o[ar]).toBe('string');
  expect((o[ar] as string).length).toBeGreaterThan(0);
  expect(typeof o[en]).toBe('string');
  expect((o[en] as string).length).toBeGreaterThan(0);
};

describe('bilingual names (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let admin: Awaited<ReturnType<typeof login>>;
  let F: Awaited<ReturnType<typeof factoryIds>>;

  beforeAll(async () => {
    app = await createApp();
    admin = await login(app, 'admin');
    F = await factoryIds(prisma);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  const get = async (path: string) => (await http(app).get(path).set(admin.auth).expect(200)).body;

  it('every named record comes back with both names', async () => {
    const users = await get('/users');
    users.items.forEach((u: Record<string, unknown>) => hasBoth(u, 'fullNameAr', 'fullNameEn'));
    const me = await get('/me');
    hasBoth(me, 'fullNameAr', 'fullNameEn');
    expect(me.preferredLanguage).toBe('ar');
    const login1 = await http(app)
      .post('/auth/login')
      .send({ username: 'gamal', password: 'Demo@1234' })
      .expect(200);
    hasBoth(login1.body.user, 'fullNameAr', 'fullNameEn');
    expect(login1.body.user.preferredLanguage).toBe('ar');

    (await get('/roles')).forEach((r: Record<string, unknown>) => hasBoth(r));
    (await get('/meta/roles')).forEach((r: Record<string, unknown>) => hasBoth(r));
    const scopes = await get('/meta/scopes');
    [...scopes.factories, ...scopes.warehouses].forEach((x: Record<string, unknown>) => hasBoth(x));

    const tree = await get('/structure/tree');
    for (const f of tree.factories) {
      hasBoth(f);
      for (const w of f.warehouses) {
        hasBoth(w);
        w.locations.forEach((l: Record<string, unknown>) => hasBoth(l));
      }
    }
    (await get('/categories')).forEach((x: Record<string, unknown>) => hasBoth(x));
    (await get('/units')).forEach((x: Record<string, unknown>) => hasBoth(x));
    (await get('/currencies')).forEach((x: Record<string, unknown>) => hasBoth(x));
    const bases = await get('/item-bases');
    bases.items.forEach((b: Record<string, unknown>) => {
      hasBoth(b);
      hasBoth(b.category as Record<string, unknown>);
      hasBoth(b.stockUnit as Record<string, unknown>);
    });
    const items = await get('/items');
    items.items.forEach((i: Record<string, unknown>) =>
      hasBoth(i, 'variantNameAr', 'variantNameEn'),
    );
    const detail = await get('/item-bases/' + bases.items[0].id);
    detail.items.forEach((i: Record<string, unknown>) =>
      hasBoth(i, 'variantNameAr', 'variantNameEn'),
    );

    for (const path of ['/customers', '/suppliers', '/workshops']) {
      const res = await get(path);
      // Seeded parties all have an English name; the field is always present (nullable for others).
      // Other tests create parties without an English name, so only the seeded ones must have both.
      res.items.forEach((p: Record<string, unknown>) => expect(p).toHaveProperty('nameEn'));
      res.items
        .filter((p: { nameEn: string | null }) => p.nameEn)
        .forEach((p: Record<string, unknown>) => hasBoth(p));
      expect(res.items.some((p: { nameEn: string | null }) => p.nameEn)).toBe(true);
    }
    const perms = await get('/meta/permissions');
    perms.modules.forEach((m: { labelEn: string; permissions: Record<string, unknown>[] }) => {
      expect(m.labelEn).toBeTruthy();
      m.permissions.forEach((p) => hasBoth(p));
    });
    const mine = await get('/me/permissions');
    expect(mine.length).toBeGreaterThan(0);
  });

  it('GET /meta/enums has an English label for every value', async () => {
    const body = await get('/meta/enums');
    for (const [name, values] of Object.entries(PRISMA_ENUMS)) {
      const list = body.enums[name] as { value: string; labelAr: string; labelEn: string }[];
      expect(list.map((x) => x.value).sort()).toEqual(Object.keys(values).sort());
      list.forEach((x) => {
        expect(x.labelAr).toBeTruthy();
        expect(x.labelEn).toMatch(/^[\x20-\x7E]+$/);
      });
    }
    Object.values(body.documentStatuses as Record<string, { labelEn: string }[]>).forEach((l) =>
      l.forEach((x) => expect(x.labelEn).toBeTruthy()),
    );
    (body.auditEvents as { labelEn: string }[]).forEach((x) => expect(x.labelEn).toBeTruthy());
  });

  it('"navy" and "كحلي" find the same items', async () => {
    const codes = async (q: string) =>
      // Only the seeded bases: other tests add items whose colour is "كحلي" with some other English name.
      ((await get(`/items?q=${encodeURIComponent(q)}&pageSize=200`)).items as { code: string }[])
        .map((i) => i.code)
        .filter((c) => /^(TW|PV|LS|BH|TH|SC)-/.test(c))
        .sort();
    const en = await codes('navy');
    const ar = await codes('كحلي');
    expect(en.length).toBeGreaterThan(0);
    expect(en).toEqual(expect.arrayContaining(['TW-01', 'PV-01']));
    expect(en).toEqual(ar);
    // The English base name works too, and so does the Arabic one.
    expect(await codes('turkish wool')).toEqual(
      expect.arrayContaining(['TW-01', 'TW-02', 'TW-03']),
    );
  });

  it('the NOT NULL constraints are in the database', async () => {
    const cat = await prisma.category.findFirstOrThrow();
    const unit = await prisma.unit.findFirstOrThrow();
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO units (id, code, name_ar, updated_at) VALUES (gen_random_uuid(), 'NN1', 'x', now())`,
      ),
    ).rejects.toThrow(/name_en|null/i);
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO factories (id, code, name_ar, updated_at) VALUES (gen_random_uuid(), 'NN1', 'x', now())`,
      ),
    ).rejects.toThrow(/name_en|null/i);
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO users (id, username, full_name_ar, password_hash, updated_at) VALUES (gen_random_uuid(), 'nn1', 'x', 'h', now())`,
      ),
    ).rejects.toThrow(/full_name_en|null/i);
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO currencies (code, name_ar, default_rate, updated_at) VALUES ('NN1', 'x', 1, now())`,
      ),
    ).rejects.toThrow(/name_en|null/i);
    expect(cat && unit).toBeTruthy();
    // Customers, suppliers and workshops may have no English name.
    const c = await prisma.customer.create({
      data: { nameAr: rndName('عميل'), type: 'RETAIL', searchText: 'x' },
    });
    expect(c.nameEn).toBeNull();
    // preferred_language only accepts ar or en.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE users SET preferred_language = 'fr' WHERE username = 'owner'`,
      ),
    ).rejects.toThrow(/check/i);
  });

  it('an admin cannot save a user or a warehouse without both names', async () => {
    const user = { username: `bi_${Date.now()}`, temporaryPassword: 'Temp#12345' };
    await http(app)
      .post('/users')
      .set(admin.auth)
      .send({ ...user, fullNameAr: 'مستخدم' })
      .expect(400);
    await http(app)
      .post('/users')
      .set(admin.auth)
      .send({ ...user, fullNameEn: 'User' })
      .expect(400);
    const ok = await http(app)
      .post('/users')
      .set(admin.auth)
      .send({ ...user, fullNameAr: 'مستخدم جديد', fullNameEn: 'New User' })
      .expect(201);
    hasBoth(ok.body, 'fullNameAr', 'fullNameEn');

    const wh = { factoryId: F.F1, code: `BW${Date.now().toString().slice(-6)}`, kind: 'FABRIC' };
    await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({ ...wh, nameAr: 'مخزن' })
      .expect(400);
    await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({ ...wh, nameEn: 'Store' })
      .expect(400);
    await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({ ...wh, nameAr: 'مخزن', nameEn: 'Store' })
      .expect(201);
  });

  it('names are validated and cleaned: Arabic letters, allowed English characters, collapsed spaces', async () => {
    const base = { factoryId: F.F1, kind: 'FABRIC' };
    const code = () => `V${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    // Arabic name without Arabic letters
    await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({ ...base, code: code(), nameAr: 'Store 1', nameEn: 'Store' })
      .expect(400);
    // English name with a forbidden character, or with Arabic letters
    await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({ ...base, code: code(), nameAr: 'مخزن', nameEn: 'Store_1!' })
      .expect(400);
    await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({ ...base, code: code(), nameAr: 'مخزن', nameEn: 'مخزن' })
      .expect(400);
    // Allowed punctuation passes, and spaces are trimmed and collapsed.
    const res = await http(app)
      .post('/warehouses')
      .set(admin.auth)
      .send({
        ...base,
        code: code(),
        nameAr: '  مخزن   الأقمشة  ',
        nameEn: '  Fabric   Store (A&B) 1/2 - x.y, z  ',
      })
      .expect(201);
    expect(res.body.nameAr).toBe('مخزن الأقمشة');
    expect(res.body.nameEn).toBe('Fabric Store (A&B) 1/2 - x.y, z');
    const v = await http(app).post('/validate-missing').set(admin.auth).send({});
    expect(v.status).toBe(404);
  });

  it('customers, suppliers and workshops: English name is optional but validated', async () => {
    const r1 = await http(app)
      .post('/customers')
      .set(admin.auth)
      .send({ nameAr: rndName('عميل'), type: 'RETAIL' })
      .expect(201);
    expect(r1.body.nameEn).toBeNull();
    await http(app)
      .post('/customers')
      .set(admin.auth)
      .send({ nameAr: rndName('عميل'), nameEn: 'Bad_Name!', type: 'RETAIL' })
      .expect(400);
    const r2 = await http(app)
      .post('/workshops')
      .set(admin.auth)
      .send({ nameAr: rndName('ورشة'), nameEn: 'Test   Workshop' })
      .expect(201);
    expect(r2.body.nameEn).toBe('Test Workshop');
  });

  it('PATCH /me changes the language of the caller only', async () => {
    const u = await makeUser(prisma, { role: 'storekeeper', factoryCode: 'F1' });
    const { auth } = await login(app, u.username);
    const res = await http(app)
      .patch('/me')
      .set(auth)
      .send({ preferredLanguage: 'en' })
      .expect(200);
    expect(res.body.preferredLanguage).toBe('en');
    expect((await http(app).get('/me').set(auth).expect(200)).body.preferredLanguage).toBe('en');
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).preferredLanguage,
    ).toBe('ar');
    await http(app).patch('/me').set(auth).send({ preferredLanguage: 'fr' }).expect(400);
    await http(app).patch('/me').send({ preferredLanguage: 'en' }).expect(401);
    const rows = await prisma.auditLog.findMany({
      where: { userId: u.id, action: 'users.update', result: 'SUCCESS' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].after).toMatchObject({ preferredLanguage: 'en' });
  });

  it('error bodies carry code, message, messageAr and messageEn', async () => {
    const gamal = await login(app, 'gamal');
    const forbidden = await http(app).get('/users').set(gamal.auth).expect(403);
    expect(forbidden.body).toEqual({
      code: 'FORBIDDEN',
      message: 'مش مسموح لك تعمل العملية دي',
      messageAr: 'مش مسموح لك تعمل العملية دي',
      messageEn: 'You are not allowed to do this',
    });
    const unauth = await http(app).get('/users').expect(401);
    expect(unauth.body).toMatchObject({ code: 'UNAUTHORIZED', messageEn: 'Please sign in first' });
    const missing = await http(app)
      .get('/items/00000000-0000-4000-8000-000000000000')
      .set(admin.auth)
      .expect(404);
    expect(missing.body.messageEn).toBeTruthy();
    expect(missing.body.messageAr).toBe(missing.body.message);
    const invalid = await http(app).post('/units').set(admin.auth).send({ code: 'x' }).expect(400);
    expect(invalid.body).toMatchObject({ messageEn: 'Invalid data' });
    // Dynamic text carries its own English message.
    const bad = await http(app)
      .post('/auth/login')
      .send({ username: 'owner', password: 'wrong' })
      .expect(401);
    expect(bad.body).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      messageEn: 'Wrong username or password',
    });
    // Every business error answer has an English message made of plain ASCII.
    const base = (await get('/item-bases')).items[0];
    const dupCode = await http(app)
      .post('/item-bases')
      .set(admin.auth)
      .send({
        code: base.code,
        nameAr: 'صنف',
        nameEn: 'Item',
        categoryId: base.categoryId,
        stockUnitId: base.stockUnitId,
        purchaseUnitId: base.stockUnitId,
        purchaseFactor: '1',
      })
      .expect(409);
    expect(dupCode.body.messageEn).toMatch(/^[\x20-\x7E]+$/);
  });

  it('a name change keeps both names in the audit before and after', async () => {
    const code = rndBaseCode();
    const cat = await prisma.category.findFirstOrThrow({ where: { code: 'FABRIC' } });
    const unit = await prisma.unit.findFirstOrThrow({ where: { code: 'M' } });
    const base = (
      await http(app)
        .post('/item-bases')
        .set(admin.auth)
        .send({
          code,
          nameAr: rndName('قماش'),
          nameEn: rndEn('Fabric'),
          categoryId: cat.id,
          stockUnitId: unit.id,
          purchaseUnitId: unit.id,
          purchaseFactor: '1',
        })
        .expect(201)
    ).body;
    // Only the English name changes.
    await http(app)
      .patch(`/item-bases/${base.id}`)
      .set(admin.auth)
      .send({ nameEn: 'Renamed Fabric' })
      .expect(200);
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: base.id, result: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    expect(row.before).toMatchObject({ nameAr: base.nameAr, nameEn: base.nameEn });
    expect(row.after).toMatchObject({ nameAr: base.nameAr, nameEn: 'Renamed Fabric' });
    expect(JSON.stringify(row.after)).not.toContain('searchText');
    // The variants' search text follows the new English base name.
    const v = await http(app)
      .post(`/item-bases/${base.id}/items`)
      .set(admin.auth)
      .send({ variantNameAr: 'أحمر', variantNameEn: 'Red' })
      .expect(201);
    const found = await get(`/items?q=${encodeURIComponent('renamed red')}`);
    expect(found.items.map((i: { id: string }) => i.id)).toContain(v.body.id);
  });
});
