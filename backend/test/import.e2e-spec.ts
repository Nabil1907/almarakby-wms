import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';
import { auditCount, createApp, http, login, rndBaseCode } from './helpers';

const HEADERS = [
  'كود الصنف الأساسي',
  'اسم الصنف الأساسي',
  'اسم الصنف الأساسي بالإنجليزي',
  'النوع',
  'وحدة المخزون',
  'وحدة الشراء',
  'معامل الشراء',
  'المنشأ',
  'المواصفات',
  'اللون أو المقاس',
  'اللون أو المقاس بالإنجليزي',
  'الحد الأدنى',
];

async function xlsx(rows: (string | number)[][], headers = HEADERS): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('البيانات');
  ws.addRow(headers);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Excel import (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let admin: Awaited<ReturnType<typeof login>>;
  let keeper: Awaited<ReturnType<typeof login>>;

  beforeAll(async () => {
    app = await createApp();
    admin = await login(app, 'admin');
    keeper = await login(app, 'keeper1');
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const upload = (type: string, buf: Buffer, auth = admin.auth) =>
    http(app).post(`/import/${type}/validate`).set(auth).attach('file', buf, 'items.xlsx');

  it('the template has Arabic headers, an instructions sheet and dropdowns', async () => {
    const res = await http(app)
      .get('/import/items/template')
      .set(admin.auth)
      .buffer()
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(
      expect.arrayContaining(['تعليمات', 'البيانات']),
    );
    const data = wb.getWorksheet('البيانات')!;
    expect(data.getRow(1).values).toEqual(expect.arrayContaining(HEADERS));
    expect(data.getCell('D2').dataValidation.type).toBe('list');
    await http(app).get('/import/items/template').set(keeper.auth).expect(403);
  });

  it('20 rows with 4 bad ones: exactly those 4 errors; commit writes 16 items and one audit row', async () => {
    const codes = Array.from({ length: 20 }, () => rndBaseCode());
    const uniq = [...new Set(codes)];
    const rows: (string | number)[][] = Array.from({ length: 20 }, (_, i) => [
      `${uniq[i % uniq.length]}`,
      `صنف ${i}`,
      `Item ${i}`,
      'أقمشة',
      'متر',
      '',
      '',
      'تركيا',
      '',
      `لون ${i}`,
      `Colour ${i}`,
      10,
    ]);
    // Make every row its own base so a bad row cannot disturb a good one.
    const bases = new Set<string>();
    while (bases.size < 20) bases.add(rndBaseCode());
    [...bases].forEach((c, i) => (rows[i][0] = c));
    rows[3][3] = 'نوع غلط'; // unknown category
    rows[8][9] = ''; // missing Arabic variant
    rows[14][6] = 'abc'; // bad factor
    rows[17][10] = ''; // missing English variant

    const v = await upload('items', await xlsx(rows)).expect(200);
    expect(v.body).toMatchObject({ status: 'VALIDATED', totalRows: 20, validRows: 16 });
    const errors = v.body.errors as { row: number; column: string; message: string }[];
    expect(errors.map((e) => [e.row, e.column])).toEqual([
      [5, 'النوع'],
      [10, 'اللون أو المقاس'],
      [16, 'معامل الشراء'],
      [19, 'اللون أو المقاس بالإنجليزي'],
    ]);
    errors.forEach((e) => expect(e.message).toMatch(/[؀-ۿ]/));
    expect(await prisma.itemBase.count({ where: { code: { in: [...bases] } } })).toBe(0); // validate writes nothing

    const before = await auditCount(prisma);
    const c = await http(app).post(`/import/${v.body.id}/commit`).set(admin.auth).expect(200);
    expect(c.body).toMatchObject({
      status: 'COMMITTED',
      summary: { rows: 16, itemsCreated: 16, basesCreated: 16 },
    });
    expect(await prisma.item.count({ where: { base: { code: { in: [...bases] } } } })).toBe(16);
    expect((await auditCount(prisma)) - before).toBe(1);
    // Items got generated codes and a company-wide minimum.
    const item = await prisma.item.findFirstOrThrow({
      where: { base: { code: { in: [...bases] } } },
      include: { minLevels: true, base: true },
    });
    expect(item.code).toBe(`${item.base.code}-01`);
    expect(item.minLevels).toHaveLength(1);
    expect(item.variantNameEn).toMatch(/^Colour \d+$/);
    // A second commit is refused.
    await http(app).post(`/import/${v.body.id}/commit`).set(admin.auth).expect(409);
  });

  it('a failure at commit time writes nothing and marks the job FAILED', async () => {
    const [a, b] = [rndBaseCode() + 'X', rndBaseCode()].map((c) => c.slice(0, 3));
    const rows = [
      [a, 'صنف أول', 'First item', 'أقمشة', 'متر', '', '', '', '', 'أحمر', 'Red', ''],
      [b, 'صنف ثان', 'Second item', 'أقمشة', 'متر', '', '', '', '', 'أزرق', 'Blue', ''],
    ];
    const v = await upload('items', await xlsx(rows)).expect(200);
    expect(v.body.validRows).toBe(2);
    // Meanwhile someone creates base `b` with a different category: row 3 no longer fits.
    const cat = await prisma.category.findUniqueOrThrow({ where: { code: 'BUTTON' } });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { code: 'M' } });
    await prisma.itemBase.create({
      data: {
        code: b,
        nameAr: 'تعارض',
        nameEn: 'Conflict',
        categoryId: cat.id,
        stockUnitId: unit.id,
        purchaseUnitId: unit.id,
        searchText: 'تعارض',
      },
    });

    const res = await http(app).post(`/import/${v.body.id}/commit`).set(admin.auth).expect(409);
    expect(res.body.code).toBe('IMPORT_COMMIT_FAILED');
    expect(await prisma.itemBase.count({ where: { code: a } })).toBe(0); // the first base was rolled back too
    expect(await prisma.item.count({ where: { base: { code: { in: [a, b] } } } })).toBe(0);
    expect((await prisma.importJob.findUniqueOrThrow({ where: { id: v.body.id } })).status).toBe(
      'FAILED',
    );
  });

  it('customers import: unknown type, bad phone and duplicate names are reported per row', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('البيانات');
    ws.addRow(['اسم العميل', 'الاسم بالإنجليزي', 'النوع', 'الهاتف', 'ملاحظات']);
    const n = Date.now();
    ws.addRow([`عميل جديد ${n}`, `New customer ${n}`, 'جملة', `010${String(n).slice(-8)}`, '']);
    ws.addRow([`عميل ثاني ${n}`, '', 'غلط', '', '']);
    ws.addRow([`عميل ثالث ${n}`, '', 'Retail', '12', '']);
    ws.addRow([`عميل جديد ${n}`, 'Dup!', 'شركات', '', '']);
    const v = await upload('customers', Buffer.from(await wb.xlsx.writeBuffer())).expect(200);
    expect(v.body.validRows).toBe(1);
    expect(v.body.errors.map((e: { row: number; column: string }) => [e.row, e.column])).toEqual([
      [3, 'النوع'],
      [4, 'الهاتف'],
      [5, 'اسم العميل'],
      [5, 'الاسم بالإنجليزي'],
    ]);
    await http(app).post(`/import/${v.body.id}/commit`).set(keeper.auth).expect(403);
    await http(app).post(`/import/${v.body.id}/commit`).set(admin.auth).expect(200);
  });

  it('rejects files that are not Excel, empty files and wrong headers', async () => {
    await upload('items', Buffer.from('not a spreadsheet')).expect(400);
    await upload('items', await xlsx([])).expect(400);
    const bad = await upload('items', await xlsx([['a']], ['عمود غريب'])).expect(400);
    expect(bad.body.code).toBe('MISSING_COLUMNS');
  });

  it('an unknown import type is a 400', async () => {
    await http(app).get('/import/rolls/template').set(admin.auth).expect(400);
  });

  describe('(0.8) ITEM_WAREHOUSE_SETTINGS: minimums and locations per warehouse', () => {
    const IW_HEADERS = ['كود الصنف', 'كود المخزن', 'الحد الأدنى', 'أماكن التخزين'];
    const iwXlsx = (rows: (string | number)[][]) => xlsx(rows, IW_HEADERS);

    const makeItem = async (suffix: string) => {
      const cat = await prisma.category.findUniqueOrThrow({ where: { code: 'FABRIC' } });
      const unit = await prisma.unit.findUniqueOrThrow({ where: { code: 'M' } });
      const code = rndBaseCode();
      const base = await prisma.itemBase.create({
        data: {
          code,
          nameAr: `قماش ${suffix}`,
          nameEn: `Fabric ${suffix}`,
          categoryId: cat.id,
          stockUnitId: unit.id,
          purchaseUnitId: unit.id,
          searchText: code,
        },
      });
      return prisma.item.create({
        data: {
          code: `${code}-01`,
          baseId: base.id,
          variantNameAr: 'لون',
          variantNameEn: 'Colour',
          searchText: `${code}-01`,
        },
      });
    };
    const makeWarehouse = async (factoryCode: 'F1' | 'F2') => {
      const factory = await prisma.factory.findUniqueOrThrow({ where: { code: factoryCode } });
      const code = `IW-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      return prisma.warehouse.create({
        data: {
          code,
          nameAr: 'مخزن اختبار',
          nameEn: 'Test warehouse',
          factoryId: factory.id,
          kind: 'FABRIC',
          liveFrom: new Date('2020-01-01'),
        },
      });
    };
    const makeLocation = (warehouseId: string, code: string) =>
      prisma.location.create({
        data: { warehouseId, code, nameAr: `رف ${code}`, nameEn: `Shelf ${code}` },
      });

    it('30 items across 2 warehouses get their minimum and locations in one go', async () => {
      const wh1 = await makeWarehouse('F1');
      const wh2 = await makeWarehouse('F2');
      const [locA, locB] = await Promise.all([
        makeLocation(wh1.id, 'A-1'),
        makeLocation(wh1.id, 'A-2'),
      ]);
      const items = await Promise.all(Array.from({ length: 30 }, (_, i) => makeItem(`${i}`)));

      const rows: (string | number)[][] = items
        .slice(0, 15)
        .map((it) => [it.code, wh1.code, '5', `${locA.code},${locB.code}`]);
      rows.push(...items.slice(15, 30).map((it) => [it.code, wh2.code, '12.5', '']));

      const v = await upload('item_warehouse_settings', await iwXlsx(rows)).expect(200);
      expect(v.body).toMatchObject({ status: 'VALIDATED', totalRows: 30, validRows: 30 });

      const c = await http(app).post(`/import/${v.body.id}/commit`).set(admin.auth).expect(200);
      expect(c.body.summary).toMatchObject({ rows: 30, minLevelsSet: 30, locationsSet: 15 });

      const minLevel = await prisma.itemMinLevel.findFirstOrThrow({
        where: { itemId: items[0].id, warehouseId: wh1.id },
      });
      expect(minLevel.minQty.toString()).toBe('5');
      const locs = await prisma.itemLocation.findMany({
        where: { itemId: items[0].id },
        select: { location: { select: { code: true } } },
      });
      expect(locs.map((l) => l.location.code).sort()).toEqual(['A-1', 'A-2']);
      const minLevel2 = await prisma.itemMinLevel.findFirstOrThrow({
        where: { itemId: items[29].id, warehouseId: wh2.id },
      });
      expect(minLevel2.minQty.toString()).toBe('12.5');
    });

    it('a row the caller is not allowed to change is reported as an error, not skipped', async () => {
      const gamal = await login(app, 'gamal'); // warehouse_manager, F1: items.edit_location, NOT items.edit_min
      const wh1 = await makeWarehouse('F1');
      const loc = await makeLocation(wh1.id, 'B-1');
      const item = await makeItem('perm-test');

      const v = await upload(
        'item_warehouse_settings',
        await iwXlsx([[item.code, wh1.code, '3', loc.code]]),
        gamal.auth,
      ).expect(200);
      expect(v.body.validRows).toBe(0);
      expect(v.body.errors).toEqual([expect.objectContaining({ row: 2, column: 'الحد الأدنى' })]);

      // Dropping the minimum column, only locations, succeeds for gamal.
      const v2 = await upload(
        'item_warehouse_settings',
        await iwXlsx([[item.code, wh1.code, '', loc.code]]),
        gamal.auth,
      ).expect(200);
      expect(v2.body.validRows).toBe(1);
      await http(app).post(`/import/${v2.body.id}/commit`).set(gamal.auth).expect(200);
      expect(await prisma.itemLocation.count({ where: { itemId: item.id } })).toBe(1);
    });

    it('keeper1 (neither key) cannot even open the template', async () => {
      await http(app).get('/import/item_warehouse_settings/template').set(keeper.auth).expect(403);
    });

    it('the template warehouse dropdown only lists the warehouses the caller can see', async () => {
      const gamal = await login(app, 'gamal');
      const res = await http(app)
        .get('/import/item_warehouse_settings/template')
        .set(gamal.auth)
        .buffer()
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as unknown as ExcelJS.Buffer);
      const lists = wb.getWorksheet('القوائم')!;
      const f2 = await prisma.warehouse.findFirstOrThrow({ where: { factory: { code: 'F2' } } });
      const values = lists.getColumn(2).values.filter(Boolean) as string[]; // warehouses is the 2nd list declared
      expect(values).not.toContain(f2.code);
    });
  });
});
