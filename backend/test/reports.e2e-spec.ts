import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser, type LoggedIn } from './helpers';
import { binary, harness, stockWorld, type Harness } from './stock-helpers';

type Row = Record<string, string | null>;
interface Result {
  columns: { key: string }[];
  rows: Row[];
  totals: Row;
}

/** The figures of each report against stock whose amounts are known, and who may see what. */
describe('reports (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  let owner: LoggedIn;

  const run = async (who: LoggedIn, key: string, query: Record<string, string> = {}) =>
    (await http(app).get(`/reports/${key}`).query(query).set(who.auth).expect(200)).body as Result;
  const today = () =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', dateStyle: 'short' }).format(
      new Date(),
    );
  const receiveQty = async (
    itemId: string,
    warehouseId: string,
    qty: number,
    cost: number | null,
  ) =>
    h.tx(async () =>
      h.engine.receiveQty({
        documentId: (await w.doc()).id,
        itemId,
        warehouseId,
        qty,
        unitCostEgp: cost,
        userId: w.userId,
      }),
    );

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    w = await stockWorld(h.prisma);
    owner = await login(app, 'owner');
  });
  afterAll(() => app.close());

  it('stock is valued by warehouse, and what has no cost is said, not guessed', async () => {
    const wh = await w.warehouse('ACCESSORY', undefined, 'V');
    const [a, b] = [await w.item('accessory'), await w.item('accessory')];
    await receiveQty(a.id, wh.id, 10, 5);
    await receiveQty(a.id, wh.id, 4, 7.5);
    await receiveQty(b.id, wh.id, 3, null);
    const r = await run(owner, 'stock-value', { warehouseId: wh.id });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ items: '2', qty: '17.000', value: '80.00', uncosted: '1' });
    expect(r.totals).toMatchObject({ value: '80.00', uncosted: '1' });
  });

  it("customers' fabric is counted as received and left, and never valued", async () => {
    const wh = await w.warehouse('CUSTOMER_MATERIAL', undefined, 'C');
    const item = await w.item('fabric');
    const customer = await w.customer();
    await h.tx(async () =>
      h.engine.receiveRolls({
        documentId: (await w.doc()).id,
        itemId: item.id,
        warehouseId: wh.id,
        ownerCustomerId: customer.id,
        rolls: [{ actualLength: '50', unitCostEgp: null, lot: 'L' }],
        userId: w.userId,
      }),
    );
    const mine = await run(owner, 'customer-fabric', { warehouseId: wh.id });
    expect(mine.rows).toHaveLength(1);
    expect(mine.rows[0]).toMatchObject({
      customerAr: customer.nameAr,
      received: '50.000',
      issued: '0.000',
      remaining: '50.000',
    });
    const [stock] = (await run(owner, 'stock-value', { warehouseId: wh.id })).rows;
    expect(stock).toMatchObject({ ownerEn: 'Customers', rolls: '1', value: null });
  });

  it('movement splits what was there before the period from what moved in it', async () => {
    const wh = await w.warehouse('ACCESSORY', undefined, 'M');
    const item = await w.item('accessory');
    await receiveQty(item.id, wh.id, 8, 1);
    const inside = await run(owner, 'item-movement', { warehouseId: wh.id, from: today() });
    expect(inside.rows[0]).toMatchObject({
      factoryAr: w.f1.nameAr,
      opening: '0.000',
      in: '8.000',
      closing: '8.000',
    });
    const after = await run(owner, 'item-movement', { warehouseId: wh.id, from: '2999-01-01' });
    expect(after.rows[0]).toMatchObject({ opening: '8.000', in: '0.000', closing: '8.000' });
    const before = await run(owner, 'item-movement', { warehouseId: wh.id, to: '2020-01-01' });
    expect(before.rows).toEqual([]);
    const found = await run(owner, 'item-movement', { q: item.code });
    expect(found.rows.map((r) => r.code)).toEqual([item.code]);
  });

  it('goods nothing was issued from are slow once the time has passed', async () => {
    const wh = await w.warehouse('ACCESSORY', undefined, 'S');
    const item = await w.item('accessory');
    await receiveQty(item.id, wh.id, 6, 2);
    expect((await run(owner, 'slow-stock', { warehouseId: wh.id })).rows).toEqual([]);
    // Movements are never changed by the app; only this test moves one into the past.
    await h.prisma.$transaction([
      h.prisma.$executeRawUnsafe('SET LOCAL session_replication_role = replica'),
      h.prisma
        .$executeRaw`UPDATE stock_movements SET occurred_at = now() - interval '100 days' WHERE warehouse_id = ${wh.id}::uuid`,
    ]);
    const slow = await run(owner, 'slow-stock', { warehouseId: wh.id });
    expect(slow.rows).toHaveLength(1);
    expect(slow.rows[0]).toMatchObject({ days: '100', qty: '6.000', value: '12.00', date: null });
  });

  it('a short line of a receipt is a shortage until it is decided', async () => {
    const wh = await w.warehouse('ACCESSORY', undefined, 'H');
    const item = await w.item('accessory');
    const doc = await w.doc('RECEIPT', new Date());
    await h.prisma.document.update({
      where: { id: doc.id },
      data: {
        warehouseId: wh.id,
        status: 'SHORTAGE_PENDING',
        lines: {
          create: {
            lineNo: 1,
            itemId: item.id,
            qtyInvoicedPurchaseUnit: 100,
            qtyActualPurchaseUnit: 88,
          },
        },
      },
    });
    const r = await run(owner, 'shortages', { warehouseId: wh.id, from: today(), to: today() });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ missing: '12.000', decisionEn: 'Awaiting a decision' });
    expect(r.rows[0].docNo).toMatch(/^F1-R-/);
  });

  it('fabric short on its rolls is a shortage too, in stock units', async () => {
    const wh = await w.warehouse('FABRIC', undefined, 'HR');
    const item = await w.item('fabric');
    const doc = await w.doc('RECEIPT', new Date());
    await h.prisma.document.update({
      where: { id: doc.id },
      data: {
        warehouseId: wh.id,
        status: 'CLOSED',
        lines: {
          create: {
            lineNo: 1,
            itemId: item.id,
            rolls: {
              create: [
                { supplierLength: 50, actualLength: 48 },
                { supplierLength: 50, actualLength: 50 },
              ],
            },
          },
        },
      },
    });
    const r = await run(owner, 'shortages', { warehouseId: wh.id });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ expected: '50.000', actual: '48.000', missing: '2.000' });
  });

  it('fabric back from cutting came back; the customer did not give it twice', async () => {
    const wh = await w.warehouse('CUSTOMER_MATERIAL', undefined, 'CR');
    const item = await w.item('fabric');
    const customer = await w.customer();
    for (const [type, actualLength] of [
      ['RECEIPT', '70'],
      ['CUTTING_RETURN', '6'],
    ] as const) {
      const doc = await w.doc(type, new Date());
      await h.tx(async () =>
        h.engine.receiveRolls({
          documentId: doc.id,
          itemId: item.id,
          warehouseId: wh.id,
          ownerCustomerId: customer.id,
          rolls: [{ actualLength }],
          userId: w.userId,
        }),
      );
    }
    const r = await run(owner, 'customer-fabric', { warehouseId: wh.id });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ received: '70.000', back: '6.000', remaining: '76.000' });
  });

  it('every report answers in both forms, and Excel keeps numbers as numbers', async () => {
    const list = (await http(app).get('/reports').set(owner.auth).expect(200)).body;
    expect(list).toHaveLength(10);
    for (const { key } of list) await run(owner, key);
    const wh = await w.warehouse('ACCESSORY', undefined, 'X');
    await receiveQty((await w.item('accessory')).id, wh.id, 3, 4);
    const file = await http(app)
      .get('/reports/stock-value/xlsx')
      .query({ warehouseId: wh.id, lang: 'ar' })
      .set(owner.auth)
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.body);
    const ws = wb.worksheets[0];
    const head = (ws.getRow(1).values as string[]).indexOf('القيمة');
    expect(ws.getRow(2).getCell(head).value).toBe(12);
    expect(ws.getRow(3).getCell(1).value).toBe('الإجمالي');
  });

  it('refuses days that do not exist, unknown reports and a period that ends before it starts', async () => {
    const bad = (path: string, query = {}) =>
      http(app).get(`/reports/${path}`).query(query).set(owner.auth);
    await bad('nothing').expect(404);
    await bad('losses', { from: '2026-02-31' }).expect(400);
    await bad('losses', { from: '2026-03-02', to: '2026-03-01' }).expect(400);
    await bad('losses', { from: "2026-01-01'; --" }).expect(400);
    expect((await run(owner, 'losses', { q: "x' OR 1=1 --" })).rows).toEqual([]);
  });

  describe('who sees what', () => {
    it('storekeepers and warehouse managers have no reports', async () => {
      for (const who of ['keeper1', 'gamal']) {
        const u = await login(app, who);
        await http(app).get('/reports').set(u.auth).expect(403);
        await http(app).get('/reports/stock-value').set(u.auth).expect(403);
        await http(app).get('/reports/stock-value/xlsx').set(u.auth).expect(403);
      }
    });

    it('one factory’s accountant sees that factory only', async () => {
      const f2 = await h.prisma.factory.findUniqueOrThrow({ where: { code: 'F2' } });
      const u = await makeUser(h.prisma, { role: 'accountant' });
      await h.prisma.userRole.updateMany({
        where: { userId: u.id },
        data: { scopeType: 'FACTORY', factoryId: f2.id },
      });
      const wh = await w.warehouse('ACCESSORY', undefined, 'Z');
      await receiveQty((await w.item('accessory')).id, wh.id, 3, 4);
      await app.get(PermissionService).invalidateAll();
      const who = await login(app, u.username, u.password);
      const seen = await run(who, 'stock-value');
      expect(seen.rows.every((r) => r.factoryEn === f2.nameEn)).toBe(true);
      expect((await run(who, 'item-movement')).rows.map((r) => r.warehouseAr)).not.toContain(
        wh.nameAr,
      );
      for (const q of [{ warehouseId: wh.id }, { factoryId: w.f1.id }])
        await http(app).get('/reports/stock-value').query(q).set(who.auth).expect(403);
    });

    it('without the right to prices, the money is not sent at all', async () => {
      const u = await makeUser(h.prisma, { role: 'accountant' });
      const { id } = await h.prisma.user.findUniqueOrThrow({ where: { username: u.username } });
      await h.prisma.userPermissionOverride.create({
        data: {
          userId: id,
          permissionKey: 'prices.view',
          effect: 'DENY',
          scopeType: 'ALL',
          reason: 'test',
          createdById: w.userId,
        },
      });
      await app.get(PermissionService).invalidateAll();
      const who = await login(app, u.username, u.password);
      for (const [key, col] of [
        ['stock-value', 'value'],
        ['sales', 'amount'],
        ['losses', 'value'],
      ]) {
        const r = await run(who, key);
        expect(r.columns.map((c) => c.key)).not.toContain(col);
        expect(r.totals).not.toHaveProperty(col);
        for (const row of r.rows) expect(row).not.toHaveProperty(col);
      }
    });
  });
});
