import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import {
  auditCount,
  createApp,
  http,
  login,
  markItemUsed,
  rndBaseCode,
  rndName,
  rndEn,
} from './helpers';

describe('catalog (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let admin: Awaited<ReturnType<typeof login>>;
  let gamal: Awaited<ReturnType<typeof login>>;
  let ref: {
    fabric: string;
    accessory: string;
    m: string;
    pc: string;
    gross: string;
    fab1: string;
    fab2: string;
  };

  beforeAll(async () => {
    app = await createApp();
    admin = await login(app, 'admin');
    gamal = await login(app, 'gamal');
    const id = async (m: 'category' | 'unit', code: string) =>
      (
        await (
          prisma[m] as never as { findUniqueOrThrow(a: object): Promise<{ id: string }> }
        ).findUniqueOrThrow({ where: { code } })
      ).id;
    ref = {
      fabric: await id('category', 'FABRIC'),
      accessory: await id('category', 'BUTTON'),
      m: await id('unit', 'M'),
      pc: await id('unit', 'PC'),
      gross: await id('unit', 'GROSS'),
      fab1: (await prisma.warehouse.findUniqueOrThrow({ where: { code: 'F1-FAB' } })).id,
      fab2: (await prisma.warehouse.findUniqueOrThrow({ where: { code: 'F2-FAB' } })).id,
    };
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const newBase = async (extra: object = {}) => {
    const body = {
      code: rndBaseCode(),
      nameAr: rndName('قماش'),
      nameEn: rndEn(),
      categoryId: ref.fabric,
      stockUnitId: ref.m,
      purchaseUnitId: ref.m,
      purchaseFactor: '1',
      ...extra,
    };
    const res = await http(app).post('/item-bases').set(admin.auth).send(body).expect(201);
    return res.body as { id: string; code: string; nameAr: string };
  };
  const addVariant = (baseId: string, name: string) =>
    http(app)
      .post(`/item-bases/${baseId}/items`)
      .set(admin.auth)
      .send({
        variantNameAr: name,
        variantNameEn: `Colour ${Math.random().toString(36).slice(2, 8)}`,
      });

  it('a new linen base with 3 colours gets LT-01, LT-02, LT-03 style codes, and search finds them', async () => {
    const base = await newBase({ nameAr: 'قماش كتان تركي' });
    const codes: string[] = [];
    for (const c of ['كحلي', 'بيج', 'رمادي'])
      codes.push((await addVariant(base.id, c).expect(201)).body.code);
    expect(codes).toEqual([`${base.code}-01`, `${base.code}-02`, `${base.code}-03`]);

    for (const q of ['كتان', 'كتان تركى']) {
      const res = await http(app)
        .get('/items')
        .query({ q, baseId: base.id })
        .set(admin.auth)
        .expect(200);
      expect(res.body.items.map((i: { code: string }) => i.code).sort()).toEqual(codes);
    }
  });

  it('(0.2) a base renamed directly in SQL, bypassing the service, is still found through its items', async () => {
    const base = await newBase({ nameAr: 'قماش صوف ايطالي' });
    const variantCode = (await addVariant(base.id, 'كحلي').expect(201)).body.code;

    // Bypasses ItemBasesService.update() entirely: item.searchText is NOT re-synced (and must not need to be).
    const newNameAr = `قماش حرير ${Math.random().toString(36).slice(2, 8)}`;
    await prisma.$executeRawUnsafe(
      `UPDATE item_bases SET name_ar = $1, search_text = $2 WHERE id = $3::uuid`,
      newNameAr,
      newNameAr,
      base.id,
    );

    const res = await http(app).get('/items').query({ q: newNameAr }).set(admin.auth).expect(200);
    expect(res.body.items.map((i: { code: string }) => i.code)).toContain(variantCode);

    // The item's own searchText was never touched: it still has no trace of the base's new name.
    const raw = await prisma.item.findFirst({
      where: { code: variantCode },
      select: { searchText: true },
    });
    expect(raw!.searchText).not.toContain('حرير');
  });

  it('two variants added in parallel get different codes', async () => {
    const base = await newBase();
    const res = await Promise.all([addVariant(base.id, 'أحمر'), addVariant(base.id, 'أزرق')]);
    expect(res.map((r) => r.status)).toEqual([201, 201]);
    expect(new Set(res.map((r) => r.body.code)).size).toBe(2);
  });

  it('the 100th variant gets a 3-digit code', async () => {
    const base = await newBase();
    await prisma.item.createMany({
      data: Array.from({ length: 99 }, (_, i) => ({
        code: `${base.code}-${String(i + 1).padStart(2, '0')}`,
        baseId: base.id,
        variantNameAr: `لون ${i + 1}`,
        variantNameEn: `Colour ${i + 1}`,
        searchText: `لون ${i + 1}`,
      })),
    });
    const res = await addVariant(base.id, 'لون المئة').expect(201);
    expect(res.body.code).toBe(`${base.code}-100`);
  });

  it('a used base keeps its factor, units and category (409, unchanged); the name can change', async () => {
    const base = await newBase({
      categoryId: ref.accessory,
      stockUnitId: ref.pc,
      purchaseUnitId: ref.gross,
      purchaseFactor: '144',
    });
    const item = (await addVariant(base.id, 'أسود').expect(201)).body;
    // Before use everything is editable.
    await http(app)
      .patch(`/item-bases/${base.id}`)
      .set(admin.auth)
      .send({ purchaseFactor: '12' })
      .expect(200);
    await markItemUsed(prisma, item.id, ref.fab1);

    for (const patch of [
      { purchaseFactor: '144' },
      { categoryId: ref.fabric },
      { purchaseUnitId: ref.pc, purchaseFactor: '1' },
    ]) {
      const res = await http(app)
        .patch(`/item-bases/${base.id}`)
        .set(admin.auth)
        .send(patch)
        .expect(409);
      expect(res.body.code).toBe('FIELD_LOCKED');
    }
    const row = await prisma.itemBase.findUniqueOrThrow({ where: { id: base.id } });
    expect(row.purchaseFactor.toString()).toBe('12');
    expect(row.categoryId).toBe(ref.accessory);
    await http(app)
      .patch(`/item-bases/${base.id}`)
      .set(admin.auth)
      .send({ nameAr: 'اسم جديد للصنف' })
      .expect(200);
  });

  it('a category tracking mode locks once an item under it is used', async () => {
    const cat = (
      await http(app)
        .post('/categories')
        .set(admin.auth)
        .send({
          code: `C${Date.now().toString().slice(-8)}`,
          nameAr: rndName('نوع'),
          nameEn: rndEn(),
          trackingMode: 'ROLL',
        })
        .expect(201)
    ).body;
    await http(app)
      .patch(`/categories/${cat.id}`)
      .set(admin.auth)
      .send({ trackingMode: 'QUANTITY' })
      .expect(200);
    const base = await newBase({ categoryId: cat.id });
    const item = (await addVariant(base.id, 'لون').expect(201)).body;
    await markItemUsed(prisma, item.id, ref.fab1);
    const res = await http(app)
      .patch(`/categories/${cat.id}`)
      .set(admin.auth)
      .send({ trackingMode: 'ROLL' })
      .expect(409);
    expect(res.body.code).toBe('FIELD_LOCKED');
    expect((await prisma.category.findUniqueOrThrow({ where: { id: cat.id } })).trackingMode).toBe(
      'QUANTITY',
    );
  });

  it('(0.6) a purchase factor of 0.9144 (yards to metres) is accepted now that it is Decimal(18,6)', async () => {
    const yd = (await prisma.unit.findUniqueOrThrow({ where: { code: 'YD' } })).id;
    const res = await http(app)
      .post('/item-bases')
      .set(admin.auth)
      .send({
        code: rndBaseCode(),
        nameAr: rndName(),
        nameEn: rndEn(),
        categoryId: ref.fabric,
        stockUnitId: ref.m,
        purchaseUnitId: yd,
        purchaseFactor: '0.9144',
      })
      .expect(201);
    expect(res.body.purchaseFactor).toBe('0.9144');
    const row = await prisma.itemBase.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.purchaseFactor.toString()).toBe('0.9144');
  });

  it('the purchase factor must be 1 when both units are the same', async () => {
    await http(app)
      .post('/item-bases')
      .set(admin.auth)
      .send({
        code: rndBaseCode(),
        nameAr: rndName(),
        nameEn: rndEn(),
        categoryId: ref.fabric,
        stockUnitId: ref.m,
        purchaseUnitId: ref.m,
        purchaseFactor: '12',
      })
      .expect(400);
  });

  it('gamal sets TW-01 to shelf A-3 in F1, cannot touch F2 locations, and never sees them', async () => {
    const tw01 = await prisma.item.findUniqueOrThrow({ where: { code: 'TW-01' } });
    const loc = (wid: string) =>
      prisma.location.findFirstOrThrow({ where: { warehouseId: wid, code: 'A-3' } });
    const f1 = await loc(ref.fab1);
    const f2 = await loc(ref.fab2);
    // The owner puts TW-01 on an F2 shelf first.
    await http(app)
      .put(`/items/${tw01.id}/locations`)
      .set(admin.auth)
      .send({ locationIds: [f2.id] })
      .expect(200);

    await http(app)
      .put(`/items/${tw01.id}/locations`)
      .set(gamal.auth)
      .send({ locationIds: [f1.id, f2.id] })
      .expect(403);
    await http(app)
      .put(`/items/${tw01.id}/locations`)
      .set(gamal.auth)
      .send({ locationIds: [f1.id] })
      .expect(200);

    const seen = await http(app).get(`/items/${tw01.id}`).set(gamal.auth).expect(200);
    expect(seen.body.locations.map((l: { locationId: string }) => l.locationId)).toEqual([f1.id]);
    // Gamal's change did not remove the F2 shelf he cannot see.
    expect(await prisma.itemLocation.count({ where: { itemId: tw01.id, locationId: f2.id } })).toBe(
      1,
    );
    const owned = await http(app).get(`/items/${tw01.id}`).set(admin.auth).expect(200);
    expect(owned.body.locations).toHaveLength(2);
  });

  it('min levels: owner sets company-wide and per warehouse; gamal needs items.edit_min', async () => {
    const base = await newBase();
    const item = (await addVariant(base.id, 'لون').expect(201)).body;
    await http(app)
      .put(`/items/${item.id}/min-levels`)
      .set(admin.auth)
      .send({
        levels: [
          { warehouseId: null, minQty: '100' },
          { warehouseId: ref.fab1, minQty: '40.5' },
        ],
      })
      .expect(200);
    const got = await http(app).get(`/items/${item.id}`).set(admin.auth).expect(200);
    expect(got.body.minLevels).toHaveLength(2);
    await http(app)
      .put(`/items/${item.id}/min-levels`)
      .set(gamal.auth)
      .send({ levels: [] })
      .expect(403);
  });

  it('every write endpoint writes exactly one audit row', async () => {
    const base = await newBase();
    const item = (await addVariant(base.id, 'لون').expect(201)).body;
    const loc = await prisma.location.findFirstOrThrow({ where: { warehouseId: ref.fab1 } });
    const calls: [string, () => ReturnType<typeof http.prototype.post>][] = [];
    void calls;
    const writes: [string, () => Promise<{ status: number }>][] = [
      [
        'create category',
        () =>
          http(app)
            .post('/categories')
            .set(admin.auth)
            .send({
              code: `A${Date.now().toString().slice(-8)}`,
              nameAr: rndName('نوع'),
              nameEn: rndEn(),
              trackingMode: 'QUANTITY',
            }),
      ],
      [
        'create unit',
        () =>
          http(app)
            .post('/units')
            .set(admin.auth)
            .send({
              code: `U${Date.now().toString().slice(-8)}`,
              nameAr: rndName('وحدة'),
              nameEn: rndEn(),
            }),
      ],
      [
        'create base',
        () =>
          http(app).post('/item-bases').set(admin.auth).send({
            code: rndBaseCode(),
            nameAr: rndName(),
            nameEn: rndEn(),
            categoryId: ref.fabric,
            stockUnitId: ref.m,
            purchaseUnitId: ref.m,
            purchaseFactor: '1',
          }),
      ],
      [
        'edit base',
        () => http(app).patch(`/item-bases/${base.id}`).set(admin.auth).send({ spec: 'مواصفات' }),
      ],
      ['add variant', () => addVariant(base.id, 'لون آخر')],
      [
        'edit variant',
        () => http(app).patch(`/items/${item.id}`).set(admin.auth).send({ colorHex: '#112233' }),
      ],
      ['deactivate variant', () => http(app).post(`/items/${item.id}/deactivate`).set(admin.auth)],
      ['activate variant', () => http(app).post(`/items/${item.id}/activate`).set(admin.auth)],
      [
        'set locations',
        () =>
          http(app)
            .put(`/items/${item.id}/locations`)
            .set(admin.auth)
            .send({ locationIds: [loc.id] }),
      ],
      [
        'set min levels',
        () =>
          http(app)
            .put(`/items/${item.id}/min-levels`)
            .set(admin.auth)
            .send({ levels: [{ warehouseId: null, minQty: '5' }] }),
      ],
      [
        'create customer',
        () =>
          http(app)
            .post('/customers')
            .set(admin.auth)
            .send({ nameAr: rndName('عميل'), nameEn: rndEn(), type: 'RETAIL' }),
      ],
      [
        'create workshop',
        () =>
          http(app)
            .post('/workshops')
            .set(admin.auth)
            .send({ nameAr: rndName('ورشة'), nameEn: rndEn() }),
      ],
      [
        'create supplier',
        () =>
          http(app)
            .post('/suppliers')
            .set(admin.auth)
            .send({ nameAr: rndName('مورد'), nameEn: rndEn(), currencyCode: 'USD' }),
      ],
      [
        'update settings',
        () =>
          http(app)
            .put('/settings')
            .set(admin.auth)
            .send({ 'company.nameAr': rndName('شركة') }),
      ],
      [
        'change currency rate',
        () => http(app).patch('/currencies/CNY').set(admin.auth).send({ defaultRate: '7.1' }),
      ],
    ];
    for (const [label, call] of writes) {
      const before = await auditCount(prisma);
      const res = await call();
      expect([200, 201]).toContain(res.status);
      expect({ label, rows: (await auditCount(prisma)) - before }).toEqual({ label, rows: 1 });
    }
  });

  it('audit rows carry the right before and after', async () => {
    const base = await newBase();
    await http(app)
      .patch(`/item-bases/${base.id}`)
      .set(admin.auth)
      .send({ nameAr: 'اسم بعد التعديل' })
      .expect(200);
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: base.id, result: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    expect(row.before).toMatchObject({ nameAr: base.nameAr });
    expect(row.after).toMatchObject({ nameAr: 'اسم بعد التعديل' });
    expect(row.after).not.toHaveProperty('code'); // unchanged fields are not in the diff
  });

  it('adds the sizes of a finished style and colour once, and only there', async () => {
    const finished = await prisma.category.findUniqueOrThrow({ where: { code: 'FINISHED' } });
    const base = await newBase({
      categoryId: finished.id,
      stockUnitId: ref.pc,
      purchaseUnitId: ref.pc,
    });
    const style = (
      await http(app)
        .post(`/item-bases/${base.id}/items`)
        .set(admin.auth)
        .send({ variantNameAr: 'كحلي', variantNameEn: 'Navy' })
        .expect(201)
    ).body;
    const add = (id: string, sizes: string[], who = admin) =>
      http(app).post(`/items/${id}/sizes`).set(who.auth).send({ sizes });
    expect((await add(style.id, ['48', ' 50 '])).body).toHaveLength(2);
    // Asking again for one it has adds only the new one.
    const all = (await add(style.id, ['50', 'xl'])).body as {
      id: string;
      code: string;
      size: string;
    }[];
    expect(all.map((s) => [s.size, s.code]).sort()).toEqual([
      ['48', `${style.code}-48`],
      ['50', `${style.code}-50`],
      ['XL', `${style.code}-XL`],
    ]);
    expect((await add(all[0].id, ['52'])).body.code).toBe('NOT_A_STYLE');
    await add(style.id, ['4 8']).expect(400);
    await add(style.id, ['54'], gamal).expect(403);
  });

  it('links a fabric to its design and to one owner', async () => {
    const base = await newBase();
    const design = (
      await http(app)
        .post('/designs/resolve')
        .set(admin.auth)
        .send({ supplierDesignNo: `D-${rndBaseCode()}` })
    ).body;
    const customer = await prisma.customer.findFirstOrThrow();
    const add = (extra: object) =>
      http(app)
        .post(`/item-bases/${base.id}/items`)
        .set(admin.auth)
        .send({ variantNameAr: rndName('لون'), variantNameEn: rndEn(), ...extra });
    const own = await add({ designId: design.id, fabricOrigin: 'TURKISH' }).expect(201);
    expect(own.body).toMatchObject({ designId: design.id, fabricOrigin: 'TURKISH' });
    const theirs = await add({ customerId: customer.id }).expect(201);
    expect((await add({ customerId: customer.id, fabricOrigin: 'CHINESE' })).body.code).toBe(
      'TWO_OWNERS',
    );
    expect((await add({ designId: customer.id })).body.code).toBe('DESIGN_NOT_FOUND');
    const patched = await http(app)
      .patch(`/items/${theirs.body.id}`)
      .set(admin.auth)
      .send({ designId: design.id })
      .expect(200);
    expect(patched.body.designId).toBe(design.id);
  });

  it('suggests the code of a new fabric from its design, colour and owner', async () => {
    const base = await newBase();
    const design = (
      await http(app)
        .post('/designs/resolve')
        .set(admin.auth)
        .send({ supplierDesignNo: `D-${rndBaseCode()}` })
    ).body;
    const color = await prisma.color.findUniqueOrThrow({ where: { code: '012' } });
    const customer = await prisma.customer.findFirstOrThrow({ where: { code: { not: null } } });
    const suggest = async (baseId: string, query: object, who = admin) =>
      http(app).get(`/item-bases/${baseId}/suggest-code`).set(who.auth).query(query);
    const serial = String(design.serialNo).padStart(3, '0');
    const parts = { designId: design.id, colorId: color.id };

    expect((await suggest(base.id, {})).body).toMatchObject({
      code: null,
      next: `${base.code}-01`,
      missing: ['design', 'color', 'owner'],
    });
    for (const [fabricOrigin, letter] of [
      ['EGYPTIAN', 'E'],
      ['TURKISH', 'T'],
      ['CHINESE', 'C'],
    ])
      expect((await suggest(base.id, { ...parts, fabricOrigin })).body).toMatchObject({
        kind: 'FABRIC',
        code: `${serial}012${letter}`,
        missing: [],
        taken: false,
      });
    expect((await suggest(base.id, { ...parts, customerId: customer.id })).body.code).toBe(
      `C${serial}012${customer.code}`,
    );

    const code = `${serial}012T`;
    const names = { variantNameAr: rndName('لون'), variantNameEn: rndEn() };
    const add = (extra: object) =>
      http(app)
        .post(`/item-bases/${base.id}/items`)
        .set(admin.auth)
        .send({ ...names, ...extra });
    expect((await add({ colorId: design.id })).body.code).toBe('COLOR_NOT_FOUND');
    const made = await add({ ...parts, fabricOrigin: 'TURKISH', code }).expect(201);
    expect(made.body).toMatchObject({ code, colorId: color.id });
    expect((await suggest(base.id, { ...parts, fabricOrigin: 'TURKISH' })).body.taken).toBe(true);

    const button = await newBase({
      categoryId: ref.accessory,
      stockUnitId: ref.pc,
      purchaseUnitId: ref.pc,
    });
    expect((await suggest(button.id, parts)).body).toMatchObject({
      kind: 'NEXT',
      code: `${button.code}-01`,
    });
    expect((await suggest(base.id, {}, gamal)).status).toBe(403);
  });
});
