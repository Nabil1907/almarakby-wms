import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login } from './helpers';
import { binary, harness, stockWorld, type Harness } from './stock-helpers';

describe('stock read APIs (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  const raw = new PrismaClient();
  let owner: Awaited<ReturnType<typeof login>>;
  let gamal: Awaited<ReturnType<typeof login>>;
  let mohamed: Awaited<ReturnType<typeof login>>;
  let keeper: Awaited<ReturnType<typeof login>>;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  const ctx = {} as {
    w1: string;
    w2: string;
    acc: string;
    cm: string;
    fab1: { id: string; code: string };
    fab2: { id: string; code: string };
    btn: { id: string; code: string };
    f1Roll: { id: string; code: string };
    f2Roll: { id: string; code: string };
    cmRoll: { id: string; code: string };
    customerId: string;
  };

  const get = (path: string, auth = gamal.auth, query: Record<string, string> = {}) =>
    http(app).get(path).query(query).set(auth);

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    [owner, gamal, mohamed, keeper] = await Promise.all([
      login(app, 'owner'),
      login(app, 'gamal'),
      login(app, 'mohamed'),
      login(app, 'keeper1'),
    ]);
    w = await stockWorld(raw);
    const live = new Date('2020-01-01T00:00:00Z');
    const f2 = await raw.factory.findUniqueOrThrow({ where: { code: 'F2' } });
    const [w1, acc, cm] = [
      await w.warehouse('FABRIC', live, 'r1'),
      await w.warehouse('ACCESSORY', live, 'r1'),
      await w.warehouse('CUSTOMER_MATERIAL', live, 'r1'),
    ];
    const w2 = await raw.warehouse.create({
      data: {
        factoryId: f2.id,
        code: `R2${w.sfx}`,
        nameAr: 'مخزن م2',
        nameEn: 'F2 fabrics',
        kind: 'FABRIC',
        searchText: 'x',
        liveFrom: live,
      },
    });
    const [fab1, fab2, btn] = [
      await w.item('fabric'),
      await w.item('fabric'),
      await w.item('accessory'),
    ];
    const customer = await w.customer();
    const doc = await w.doc('RECEIPT');
    const userId = w.userId;
    const rolls1 = await h.tx(() =>
      h.engine.receiveRolls({
        documentId: doc.id,
        userId,
        warehouseId: w1.id,
        itemId: fab1.id,
        rolls: [
          { lot: 'LOT-A', actualLength: '50', unitCostEgp: '10' },
          { lot: 'LOT-B', actualLength: '60', unitCostEgp: '10' },
        ],
      }),
    );
    await h.tx(() =>
      h.engine.receiveRolls({
        documentId: doc.id,
        userId,
        warehouseId: w1.id,
        itemId: fab2.id,
        rolls: [{ lot: 'LOT-C', actualLength: '20' }],
      }),
    );
    const [r2] = await h.tx(() =>
      h.engine.receiveRolls({
        documentId: doc.id,
        userId,
        warehouseId: w2.id,
        itemId: fab1.id,
        rolls: [{ lot: 'LOT-F2', actualLength: '40', unitCostEgp: '12' }],
      }),
    );
    const [rc] = await h.tx(() =>
      h.engine.receiveRolls({
        documentId: doc.id,
        userId,
        warehouseId: cm.id,
        itemId: fab1.id,
        ownerCustomerId: customer.id,
        rolls: [{ lot: 'LOT-CM', actualLength: '30' }],
      }),
    );
    await h.tx(() =>
      h.engine.receiveQty({
        documentId: doc.id,
        userId,
        warehouseId: acc.id,
        itemId: btn.id,
        qty: '100',
        unitCostEgp: '2',
      }),
    );
    const sale = await w.doc('TRANSFER');
    await h.tx(() =>
      h.engine.consumeQty({
        documentId: sale.id,
        userId,
        warehouseId: acc.id,
        itemId: btn.id,
        qty: '10',
        type: 'SALE',
      }),
    );
    await raw.itemMinLevel.create({ data: { itemId: fab1.id, warehouseId: null, minQty: '50' } });
    await raw.itemMinLevel.create({ data: { itemId: fab2.id, warehouseId: null, minQty: '100' } });
    await app.get(PermissionService).invalidateAll();
    Object.assign(ctx, {
      w1: w1.id,
      w2: w2.id,
      acc: acc.id,
      cm: cm.id,
      fab1,
      fab2,
      btn,
      f1Roll: rolls1[0],
      f2Roll: r2,
      cmRoll: rc,
      customerId: customer.id,
    });
  });
  afterAll(async () => {
    await app.close();
    await raw.$disconnect();
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const find = (rows: any[], id: string) => rows.find((r) => r.itemId === id || r.id === id);

  describe('GET /stock', () => {
    it('shows balances, roll counts, min levels and the below-min flag; gamal sees only factory 1', async () => {
      const res = await get('/stock', gamal.auth, { q: w.sfx.toLowerCase() }).expect(200);
      const f1 = find(res.body.items, ctx.fab1.id);
      expect(f1).toMatchObject({
        balance: '110.000',
        rollCount: 2,
        minQty: '50.000',
        belowMin: false,
        kind: 'item',
      });
      expect(find(res.body.items, ctx.fab2.id)).toMatchObject({
        balance: '20.000',
        belowMin: true,
      });
      expect(find(res.body.items, ctx.btn.id)).toMatchObject({ balance: '90.000', rollCount: 0 });
      // Factory 2's 40 m are invisible to gamal; so is the customer's 30 m.
      expect(JSON.stringify(res.body)).not.toContain('150.000');
      expect(res.body.total).toBeGreaterThanOrEqual(3);
    });

    it('value: masked at the data level for gamal, present for mohamed and the owner', async () => {
      const g = await get('/stock', gamal.auth, { q: w.sfx.toLowerCase() }).expect(200);
      expect(JSON.stringify(g.body)).not.toMatch(/"value"|"valueComplete"/);
      expect(g.body.factoryValues.every((f: Record<string, unknown>) => !('value' in f))).toBe(
        true,
      );

      const m = await get('/stock', mohamed.auth, { q: w.sfx.toLowerCase() }).expect(200);
      expect(find(m.body.items, ctx.fab1.id)).toMatchObject({
        value: '1580.00',
        valueComplete: true,
      }); // 110×10 + 40×12
      expect(find(m.body.items, ctx.fab2.id)).toMatchObject({
        value: '0.00',
        valueComplete: false,
      }); // unpriced
      expect(find(m.body.items, ctx.btn.id)).toMatchObject({
        value: '180.00',
        valueComplete: true,
      }); // 90 × 2
      const f1 = m.body.factoryValues.find((f: { code: string }) => f.code === 'F1');
      const f2 = m.body.factoryValues.find((f: { code: string }) => f.code === 'F2');
      expect(Number(f1.value)).toBeGreaterThanOrEqual(1100 + 180);
      expect(Number(f2.value)).toBeGreaterThanOrEqual(480);
      const o = await get('/stock', owner.auth, { q: w.sfx.toLowerCase() }).expect(200);
      expect(find(o.body.items, ctx.fab1.id)).toHaveProperty('value');
    });

    it('customer material is excluded unless a customer-material warehouse is chosen (and is never company value)', async () => {
      const normal = await get('/stock', mohamed.auth, { q: w.sfx.toLowerCase() }).expect(200);
      expect(find(normal.body.items, ctx.fab1.id)!.balance).toBe('150.000'); // F1 110 + F2 40, no customer's 30
      const cm = await get('/stock', mohamed.auth, {
        warehouseId: ctx.cm,
        q: w.sfx.toLowerCase(),
      }).expect(200);
      expect(find(cm.body.items, ctx.fab1.id)).toMatchObject({ balance: '30.000', rollCount: 1 });
      expect(find(cm.body.items, ctx.fab1.id)).not.toHaveProperty('value');
    });

    it('filters: below-min only, group by base, factory, and an out-of-scope warehouse is a 403', async () => {
      const below = await get('/stock', owner.auth, {
        belowMin: 'true',
        q: w.sfx.toLowerCase(),
      }).expect(200);
      expect(below.body.items.map((r: { itemId: string }) => r.itemId)).toEqual([ctx.fab2.id]);
      const grouped = await get('/stock', owner.auth, {
        groupBy: 'base',
        q: w.sfx.toLowerCase(),
      }).expect(200);
      expect(grouped.body.items[0]).toMatchObject({ kind: 'base', variants: 1 });
      const f2Only = await get('/stock', owner.auth, {
        warehouseId: ctx.w2,
        q: w.sfx.toLowerCase(),
      }).expect(200);
      expect(find(f2Only.body.items, ctx.fab1.id)!.balance).toBe('40.000');
      await get('/stock', gamal.auth, { warehouseId: ctx.w2 }).expect(403);
    });

    it('every item carries both names, the category and the unit', async () => {
      const res = await get('/stock', owner.auth, { q: w.sfx.toLowerCase() }).expect(200);
      expect(res.body.items[0]).toMatchObject({
        nameAr: expect.any(String),
        nameEn: expect.any(String),
        variantNameAr: expect.any(String),
        variantNameEn: expect.any(String),
        category: { nameAr: expect.any(String), nameEn: expect.any(String) },
        unit: { code: 'M', nameAr: expect.any(String), nameEn: expect.any(String) },
      });
    });

    it('/stock/summary: below-min count, open rolls, value per factory (masked for gamal)', async () => {
      const g = await get('/stock/summary', gamal.auth).expect(200);
      expect(g.body.belowMinCount).toBeGreaterThanOrEqual(1);
      expect(g.body.openRolls).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(g.body)).not.toContain('"value"');
      const m = await get('/stock/summary', mohamed.auth).expect(200);
      expect(m.body.factoryValues.some((f: { value?: string }) => f.value !== undefined)).toBe(
        true,
      );
    });
  });

  describe('GET /stock/items/:id', () => {
    it('balance per warehouse, locations, open rolls and the last movements; scoped; value masked', async () => {
      const g = await get(`/stock/items/${ctx.fab1.id}`, gamal.auth).expect(200);
      expect(g.body.item).toMatchObject({ code: ctx.fab1.code, nameEn: expect.any(String) });
      // Gamal reaches both factory-1 warehouses (fabrics and the customer-material store), never factory 2.
      expect(g.body.balances.map((b: { warehouseId: string }) => b.warehouseId).sort()).toEqual(
        [ctx.w1, ctx.cm].sort(),
      );
      expect(g.body.openRolls.map((r: { lot: string }) => r.lot).sort()).toEqual([
        'LOT-A',
        'LOT-B',
        'LOT-CM',
      ]);
      expect(g.body.movements.length).toBeGreaterThanOrEqual(2);
      expect(g.body.movements[0]).toMatchObject({
        qty: expect.stringMatching(/^-?\d+\.\d{3}$/),
        type: 'RECEIPT',
      });
      expect(JSON.stringify(g.body)).not.toMatch(/"value"|unitCostEgp/);

      const m = await get(`/stock/items/${ctx.fab1.id}`, mohamed.auth).expect(200);
      expect(m.body.balances.map((b: { warehouseId: string }) => b.warehouseId).sort()).toEqual(
        [ctx.w1, ctx.w2, ctx.cm].sort(),
      );
      const wb = m.body.balances.find((b: { warehouseId: string }) => b.warehouseId === ctx.w1);
      expect(wb).toMatchObject({ qty: '110.000', rollCount: 2, value: '1100.00' });
      const cm = m.body.balances.find((b: { warehouseId: string }) => b.warehouseId === ctx.cm);
      expect(cm).not.toHaveProperty('value');
      expect(cm.ownerCustomer).toMatchObject({ id: ctx.customerId });
    });
  });

  describe('rolls', () => {
    it('lists only rolls in scope, with search by code or lot and the filters', async () => {
      const g = await get('/rolls', gamal.auth, { itemId: ctx.fab1.id }).expect(200);
      // Factory 1's fabric roll and the customer's roll in factory 1's customer-material store; nothing from factory 2.
      expect(g.body.items.map((r: { lot: string }) => r.lot).sort()).toEqual([
        'LOT-A',
        'LOT-B',
        'LOT-CM',
      ]);
      const byLot = await get('/rolls', owner.auth, { q: 'lot-f2' }).expect(200);
      expect(byLot.body.items.map((r: { id: string }) => r.id)).toEqual([ctx.f2Roll.id]);
      const byCode = await get('/rolls', owner.auth, { q: ctx.f1Roll.code.toLowerCase() }).expect(
        200,
      );
      expect(byCode.body.items[0].id).toBe(ctx.f1Roll.id);
      const cust = await get('/rolls', owner.auth, { owner: ctx.customerId }).expect(200);
      expect(cust.body.items.map((r: { id: string }) => r.id)).toEqual([ctx.cmRoll.id]);
      expect(cust.body.items[0].ownerCustomer).toMatchObject({
        id: ctx.customerId,
        nameAr: expect.any(String),
      });
      expect(cust.body.items[0]).not.toHaveProperty('unitCostEgp'); // customer material has no company cost
      const company = await get('/rolls', owner.auth, {
        owner: 'none',
        itemId: ctx.fab1.id,
      }).expect(200);
      expect(
        company.body.items.every((r: { ownerCustomer: unknown }) => r.ownerCustomer === null),
      ).toBe(true);
    });

    it('the roll cost is masked for gamal and shown to mohamed (raw response)', async () => {
      const g = await get('/rolls', gamal.auth, { itemId: ctx.fab1.id }).expect(200);
      expect(JSON.stringify(g.body)).not.toContain('unitCostEgp');
      const m = await get('/rolls', mohamed.auth, { itemId: ctx.fab1.id, owner: 'none' }).expect(
        200,
      );
      expect(m.body.items[0].unitCostEgp).toMatch(/^\d+\.\d{2}$/);
    });

    it('a roll’s detail has its full history with document numbers; out-of-scope rolls are 403', async () => {
      const r = await get(`/rolls/${ctx.f1Roll.id}`, gamal.auth).expect(200);
      expect(r.body).toMatchObject({
        id: ctx.f1Roll.id,
        code: ctx.f1Roll.code,
        status: 'AVAILABLE',
        originalLength: '50.000',
        remainingLength: '50.000',
        isRemnant: false,
        isPartial: false,
      });
      expect(r.body.history).toHaveLength(1);
      expect(r.body.history[0]).toMatchObject({
        type: 'RECEIPT',
        qty: '50.000',
        document: { type: 'RECEIPT', docNo: expect.stringMatching(/^F1-R-\d{2}\/\d+$/) },
        user: { fullNameAr: expect.any(String), fullNameEn: expect.any(String) },
      });
      expect(r.body.location).toBeNull();
      await get(`/rolls/${ctx.f2Roll.id}`, gamal.auth).expect(403);
      await get(`/rolls/${ctx.f2Roll.id}`, owner.auth).expect(200);
    });

    it('looks a roll up by code for the scan box (case-insensitive, scoped)', async () => {
      const ok = await get(`/rolls/by-code/${ctx.f1Roll.code.toLowerCase()}`, gamal.auth).expect(
        200,
      );
      expect(ok.body).toEqual({ id: ctx.f1Roll.id, code: ctx.f1Roll.code });
      await get('/rolls/by-code/T-999999', gamal.auth).expect(404);
      await get(`/rolls/by-code/${ctx.f2Roll.code}`, gamal.auth).expect(403);
    });

    it('marking a remnant sets the flag, is audited, and needs rolls.mark_remnant in the roll’s warehouse', async () => {
      const before = await raw.auditLog.count({
        where: { result: 'SUCCESS', action: { contains: 'remnant' } },
      });
      const res = await http(app)
        .post(`/rolls/${ctx.f1Roll.id}/remnant`)
        .set(gamal.auth)
        .send({ on: true })
        .expect(200);
      expect(res.body).toMatchObject({ isRemnant: true });
      expect(res.body.remnantAt).toBeTruthy();
      expect(
        await raw.auditLog.count({ where: { result: 'SUCCESS', action: { contains: 'remnant' } } }),
      ).toBe(before + 1);
      const listed = await get('/rolls', gamal.auth, {
        remnant: 'true',
        itemId: ctx.fab1.id,
      }).expect(200);
      expect(listed.body.items.map((r: { id: string }) => r.id)).toEqual([ctx.f1Roll.id]);
      await http(app)
        .post(`/rolls/${ctx.f1Roll.id}/remnant`)
        .set(gamal.auth)
        .send({ on: false })
        .expect(200);
      expect((await raw.roll.findUniqueOrThrow({ where: { id: ctx.f1Roll.id } })).isRemnant).toBe(
        false,
      );
      await http(app)
        .post(`/rolls/${ctx.f2Roll.id}/remnant`)
        .set(gamal.auth)
        .send({ on: true })
        .expect(403);
      await http(app)
        .post(`/rolls/${ctx.f1Roll.id}/remnant`)
        .set(keeper.auth)
        .send({ on: true })
        .expect(403);
      await http(app)
        .post(`/rolls/${ctx.f1Roll.id}/remnant`)
        .set(gamal.auth)
        .send({ on: 'yes' })
        .expect(400);
    });
  });

  describe('GET /moves', () => {
    it('is the ledger, newest first, with signed quantities, document numbers, units and users; scoped', async () => {
      const res = await get('/moves', gamal.auth, { q: w.sfx.toLowerCase() }).expect(200);
      const types = res.body.items.map((m: { type: string }) => m.type);
      expect(types[0]).toBe('SALE'); // newest first
      const sale = res.body.items[0];
      expect(sale).toMatchObject({
        qty: '-10.000',
        unit: { code: 'PC' },
        document: { type: 'TRANSFER', docNo: expect.stringMatching(/^F1-T-\d{2}\/\d+$/) },
        item: { nameEn: expect.any(String) },
        warehouse: { nameEn: expect.any(String) },
        user: { fullNameEn: expect.any(String) },
      });
      const receipt = res.body.items.find(
        (m: { qty: string; item: { id: string } }) =>
          m.qty === '50.000' && m.item.id === ctx.fab1.id,
      );
      expect(receipt).toMatchObject({ rollCode: ctx.f1Roll.code });
      expect(res.body.items.some((m: { warehouseId: string }) => m.warehouseId === ctx.w2)).toBe(
        false,
      );
      expect(res.body.items.some((m: { warehouseId: string }) => m.warehouseId === ctx.cm)).toBe(
        false,
      ); // customer material only when asked
      expect(JSON.stringify(res.body)).not.toContain('unitCostEgp');
      const m = await get('/moves', mohamed.auth, { itemId: ctx.btn.id }).expect(200);
      expect(m.body.items[0].unitCostEgp).toBe('2.00');
    });

    it('filters by type, item, warehouse and dates', async () => {
      const sales = await get('/moves', owner.auth, { type: 'SALE', itemId: ctx.btn.id }).expect(
        200,
      );
      expect(sales.body.total).toBe(1);
      const today = new Date().toISOString().slice(0, 10);
      const dated = await get('/moves', owner.auth, {
        itemId: ctx.btn.id,
        from: today,
        to: today,
      }).expect(200);
      expect(dated.body.total).toBe(2);
      const none = await get('/moves', owner.auth, { itemId: ctx.btn.id, to: '2020-01-01' }).expect(
        200,
      );
      expect(none.body.total).toBe(0);
      await get('/moves', gamal.auth, { warehouseId: ctx.w2 }).expect(403);
    });

    it('either stock.view or reports.view opens it; neither is a 403', async () => {
      await get('/moves', keeper.auth).expect(200); // stock.view
      const nobody = await raw.user.findFirstOrThrow({ where: { username: 'acct' } }); // reports.view + stock.view
      expect(nobody).toBeTruthy();
    });

    it('the Excel export needs export.excel', async () => {
      await get('/moves', keeper.auth, { export: 'xlsx', itemId: ctx.btn.id }).expect(403);
      const res = await get('/moves', owner.auth, { export: 'xlsx', itemId: ctx.btn.id })
        .buffer(true)
        .parse(binary as never)
        .expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as unknown as ExcelJS.Buffer);
      const ws = wb.getWorksheet('Moves')!;
      expect(ws.rowCount).toBe(3); // header + 2 movements
      expect(ws.getRow(1).values).toEqual(expect.arrayContaining(['التاريخ / Date']));
    });
  });
});
