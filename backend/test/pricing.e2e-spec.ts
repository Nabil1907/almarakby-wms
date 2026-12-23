import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { WarehouseKind } from '@prisma/client';
import Decimal from 'decimal.js';
import { http, login, type LoggedIn } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

/** Pricing a receipt, and what it does to the stock value; costs stay away from whoever may not see them. */
describe('receipt pricing (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let world: Awaited<ReturnType<typeof stockWorld>>;
  let f2: { id: string };
  const as = {} as Record<
    'owner' | 'mohamed' | 'gamal' | 'keeper1' | 'keeper2' | 'acct' | 'mgamal',
    LoggedIn
  >;
  const get = (who: keyof typeof as, path: string) => http(app).get(path).set(as[who].auth);
  const post = (who: keyof typeof as, path: string, body: object = {}) =>
    http(app).post(path).set(as[who].auth).send(body);

  const warehouse = (kind: WarehouseKind, factoryId: string) => {
    const tag = randomUUID().slice(0, 6);
    return h.prisma.warehouse.create({
      data: {
        factoryId,
        code: `PR${tag}`,
        nameAr: `مخزن ${tag}`,
        nameEn: `Store ${tag}`,
        kind,
        searchText: tag,
        liveFrom: new Date('2020-01-01'),
      },
    });
  };

  /** A posted supplier receipt: 144 buttons bought as one gross, and a 50 m roll. Nothing has a cost. */
  async function received() {
    const [buttons, fabric] = [await world.item('accessory'), await world.item('fabric')];
    await h.prisma.itemBase.update({
      where: { id: buttons.baseId },
      data: { purchaseFactor: 144 },
    });
    const wh = await warehouse('ACCESSORY', world.f1.id);
    const fabricWh = await warehouse('FABRIC', world.f1.id);
    const supplier = await h.prisma.supplier.findFirstOrThrow();
    const doc = await world.doc();
    await h.prisma.document.update({
      where: { id: doc.id },
      data: { warehouseId: wh.id, supplierId: supplier.id },
    });
    await h.prisma.documentLine.create({
      data: { documentId: doc.id, lineNo: 1, itemId: buttons.id, qtyActual: 144 },
    });
    const line = await h.prisma.documentLine.create({
      data: { documentId: doc.id, lineNo: 2, itemId: fabric.id },
    });
    const [roll] = await h.tx(async () => {
      const base = { documentId: doc.id, userId: world.userId };
      await h.engine.receiveQty({ ...base, warehouseId: wh.id, itemId: buttons.id, qty: 144 });
      return h.engine.receiveRolls({
        ...base,
        warehouseId: fabricWh.id,
        itemId: fabric.id,
        rolls: [{ actualLength: new Decimal(50) }],
      });
    });
    await h.prisma.documentLineRoll.create({ data: { lineId: line.id, rollId: roll.id } });
    return { id: doc.id, buttons, fabric, wh, fabricWh, roll };
  }
  type Received = Awaited<ReturnType<typeof received>>;
  const prices = (r: Received) => ({
    lines: [
      { itemId: r.buttons.id, unitPricePurchaseUnit: '288.00' },
      { itemId: r.fabric.id, unitPricePurchaseUnit: '120.50' },
    ],
  });
  const ids = (res: { body: { items: { id: string }[] } }) => res.body.items.map((x) => x.id);

  const balance = async (r: Received, warehouseId: string) =>
    (await get('owner', `/stock/items/${r.buttons.id}`)).body.balances.find(
      (b: { warehouseId: string }) => b.warehouseId === warehouseId,
    );
  const unpricedItems = async () =>
    (await get('owner', '/stock/summary')).body.factoryValues.find(
      (f: { factoryId: string }) => f.factoryId === world.f1.id,
    ).unpricedItems as number;

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    world = await stockWorld(h.prisma);
    f2 = await h.prisma.factory.findUniqueOrThrow({ where: { code: 'F2' } });
    for (const who of [
      'owner',
      'mohamed',
      'gamal',
      'keeper1',
      'keeper2',
      'acct',
      'mgamal',
    ] as const)
      as[who] = await login(app, who);
  });
  afterAll(() => app.close());

  it('a receipt waits for its price, gets one per item, and the stock is worth it', async () => {
    const r = await received();
    expect(ids(await get('owner', '/pricing/receipts?state=waiting').expect(200))).toContain(r.id);
    expect(await balance(r, r.wh.id)).toMatchObject({ value: '0.00', valueComplete: false });
    const unpriced = await unpricedItems();
    expect(unpriced).toBeGreaterThanOrEqual(2);
    const task = async (who: keyof typeof as) =>
      (
        (await get(who, '/me/tasks').expect(200)).body as { type: string; documentId: string }[]
      ).some((t) => t.type === 'receipt.price' && t.documentId === r.id);
    expect(await task('mohamed')).toBe(true);
    for (const who of ['owner', 'gamal', 'keeper1', 'acct', 'mgamal'] as const)
      expect(await task(who)).toBe(false);

    const done = await post('mohamed', `/pricing/receipts/${r.id}`, prices(r)).expect(200);
    // 288 for a gross of 144 is 2 a button.
    expect(done.body.lines.map((l: { unitCostEgp: string }) => l.unitCostEgp)).toEqual([
      '2.00',
      '120.50',
    ]);
    expect(await balance(r, r.wh.id)).toMatchObject({ value: '288.00', valueComplete: true });
    expect(await unpricedItems()).toBe(unpriced - 2);
    expect(await task('mohamed')).toBe(false);
    expect((await get('owner', `/rolls/${r.roll.id}`)).body.unitCostEgp).toBe('120.50');
    expect(ids(await get('owner', '/pricing/receipts?state=waiting'))).not.toContain(r.id);
    expect(ids(await get('owner', '/pricing/receipts?state=priced'))).toContain(r.id);
  });

  it('goods transferred before the receipt was priced get the cost too, and a corrected price', async () => {
    const r = await received();
    const [to, next] = [await warehouse('ACCESSORY', f2.id), await warehouse('ACCESSORY', f2.id)];
    // The same item from another receipt, priced already: its cost must not change.
    const other = await world.doc();
    await h.tx(() =>
      h.engine.receiveQty({
        documentId: other.id,
        userId: world.userId,
        warehouseId: r.wh.id,
        itemId: r.buttons.id,
        qty: 10,
        unitCostEgp: 7,
      }),
    );
    const move = async (from: string, dest: string, qty: number, arrivals: number[]) => {
      const t = await world.doc('TRANSFER');
      await h.tx(() =>
        h.engine.startTransit({
          documentId: t.id,
          userId: world.userId,
          items: [{ itemId: r.buttons.id, warehouseId: from, qty }],
        }),
      );
      for (const n of arrivals)
        await h.tx(() =>
          h.engine.endTransit({
            documentId: t.id,
            userId: world.userId,
            toWarehouseId: dest,
            received: { items: [{ itemId: r.buttons.id, qty: n }] },
          }),
        );
    };
    await move(r.wh.id, to.id, 154, [100, 54]);
    await move(to.id, next.id, 20, [20]);

    const value = (wh: string) => balance(r, wh);
    await post('owner', `/pricing/receipts/${r.id}`, prices(r)).expect(200);
    // 124 of the receipt at 2, and the 10 of the other one at 7.
    expect(await value(to.id)).toMatchObject({ value: '318.00', valueComplete: true });
    expect(await value(next.id)).toMatchObject({ value: '40.00', valueComplete: true });

    const again = prices(r);
    again.lines[0].unitPricePurchaseUnit = '432';
    await post('owner', `/pricing/receipts/${r.id}`, again).expect(200);
    expect(await value(to.id)).toMatchObject({ value: '442.00' });
    expect(await value(next.id)).toMatchObject({ value: '60.00' });
  });

  describe('a foreign invoice, shipping and customs', () => {
    const usd = (r: Received, extra: object = {}) => ({
      currencyCode: 'USD',
      exchangeRate: '50',
      lines: [
        { itemId: r.buttons.id, unitPricePurchaseUnit: '14.40' },
        { itemId: r.fabric.id, unitPricePurchaseUnit: '4.00' },
      ],
      ...extra,
    });
    const costs = (res: { body: { lines: { unitCostEgp: string }[] } }) =>
      res.body.lines.map((l) => l.unitCostEgp);

    it('is costed at the rate of the day, and shipping is added to the goods', async () => {
      const r = await received();
      // 14.40 USD a gross is 0.1 USD, 5 EGP a button; 4 USD a metre is 200 EGP.
      expect(costs(await post('mohamed', `/pricing/receipts/${r.id}`, usd(r)).expect(200))).toEqual(
        ['5.00', '200.00'],
      );
      // The goods are worth 720 + 10,000; 1,072 is a tenth of that.
      const landed = { shippingEgp: '1000', customsEgp: '72', method: 'BY_VALUE' };
      const done = await post('owner', `/pricing/receipts/${r.id}`, usd(r, { landed })).expect(200);
      expect(costs(done)).toEqual(['5.50', '220.00']);
      expect(done.body.landed).toEqual({
        shippingEgp: '1000.00',
        customsEgp: '72.00',
        method: 'BY_VALUE',
      });
      expect(await balance(r, r.wh.id)).toMatchObject({ value: '792.00', valueComplete: true });
      expect((await get('owner', `/rolls/${r.roll.id}`)).body.unitCostEgp).toBe('220.00');

      // Whoever corrects the rate later does not lose the shipping.
      const again = await post('mohamed', `/pricing/receipts/${r.id}`, {
        ...usd(r),
        exchangeRate: '100',
      }).expect(200);
      expect(costs(again)).toEqual(['10.50', '420.00']);
      const audit = await h.prisma.auditLog.findFirstOrThrow({
        where: { action: 'receipts.price', entityId: r.id, result: 'SUCCESS' },
        orderBy: { id: 'desc' },
      });
      // The audit keeps what changed: the rate and the costs, not the currency or the shipping.
      expect(audit.before).toMatchObject({ exchangeRate: '50' });
      expect(audit.after).toMatchObject({ exchangeRate: '100' });
      expect(again.body.landed.customsEgp).toBe('72.00');
      for (const item of [r.buttons, r.fabric])
        expect((await h.integrity.check(item.id)).differences).toEqual([]);
    });

    it('refuses a missing rate, an unknown currency, mixed units by quantity, and who may not', async () => {
      const r = await received();
      const landed = { shippingEgp: '100', customsEgp: '0', method: 'BY_VALUE' };
      const refused = async (who: 'owner' | 'mohamed', body: object, status = 400) =>
        (await post(who, `/pricing/receipts/${r.id}`, body).expect(status)).body.code;
      expect(await refused('owner', { ...usd(r), exchangeRate: undefined })).toBe('RATE_REQUIRED');
      expect(await refused('owner', { ...usd(r), currencyCode: 'XXX' })).toBe('UNKNOWN_CURRENCY');
      expect(await refused('owner', usd(r, { landed: { ...landed, method: 'BY_QTY' } }))).toBe(
        'MIXED_UNITS',
      );
      await refused('owner', usd(r, { landed: { ...landed, shippingEgp: '-5' } }));
      await refused('mohamed', usd(r, { landed }), 403);
      expect(await balance(r, r.wh.id)).toMatchObject({ valueComplete: false });
    });

    it('offers the rate that held on the day the goods came', async () => {
      const r = await received();
      const row = { currencyCode: 'USD', createdById: world.userId };
      const day = (n: number) => new Date(Date.now() - n * 86_400_000);
      await h.prisma.currencyRateHistory.createMany({
        data: [
          { ...row, rate: '47.1', effectiveFrom: day(9) },
          { ...row, rate: '48.2', effectiveFrom: day(5) },
          { ...row, rate: '49.3', effectiveFrom: day(1) },
        ],
      });
      await h.prisma.document.update({ where: { id: r.id }, data: { createdAt: day(3) } });
      const rates = await get('owner', `/pricing/receipts/${r.id}/rates`).expect(200);
      const rate = (code: string) =>
        rates.body.find((c: { code: string }) => c.code === code).exchangeRate;
      expect(rate('USD')).toBe('48.2');
      expect(rate('EGP')).toBe('1');
      await get('keeper1', `/pricing/receipts/${r.id}/rates`).expect(403);
    });
  });

  it('refuses half a pricing, a zero, and a customer’s own material', async () => {
    const r = await received();
    const path = `/pricing/receipts/${r.id}`;
    const half = await post('owner', path, { lines: prices(r).lines.slice(0, 1) }).expect(400);
    expect(half.body.code).toBe('PRICE_EVERY_ITEM');
    const zero = prices(r);
    zero.lines[0].unitPricePurchaseUnit = '0.10';
    expect((await post('owner', path, zero).expect(400)).body.code).toBe('PRICE_TOO_SMALL');
    const customer = await world.customer();
    await h.prisma.document.update({ where: { id: r.id }, data: { customerId: customer.id } });
    await post('owner', path, prices(r)).expect(404);
  });

  it('store staff neither price nor see a cost anywhere', async () => {
    const r = await received();
    await post('owner', `/pricing/receipts/${r.id}`, prices(r)).expect(200);
    for (const who of ['gamal', 'keeper1', 'keeper2', 'acct', 'mgamal'] as const) {
      await get(who, '/pricing/receipts').expect(403);
      await get(who, `/pricing/receipts/${r.id}`).expect(403);
      await post(who, `/pricing/receipts/${r.id}`, prices(r)).expect(403);
    }
    const paths = [
      '/stock/summary',
      `/stock?warehouseId=${r.wh.id}`,
      '/stock?groupBy=base',
      `/stock/items/${r.buttons.id}`,
      `/rolls?itemId=${r.fabric.id}`,
      `/rolls/${r.roll.id}`,
      `/moves?itemId=${r.buttons.id}`,
      '/receipts',
      `/receipts/${r.id}`,
    ];
    for (const who of ['gamal', 'keeper1'] as const)
      for (const path of paths) {
        const res = await get(who, path).expect(200);
        expect({ who, path, leaks: priceKeys(res.body) }).toEqual({ who, path, leaks: [] });
      }
    expect(priceKeys((await get('acct', `/rolls/${r.roll.id}`).expect(200)).body)).toContain(
      'unitCostEgp',
    );
  });
});

/** Every key in a payload that carries money. */
function priceKeys(v: unknown): string[] {
  if (!v || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) => [
    ...(/^value|cost|price|unpriced|totalEgp/i.test(k) && x !== null ? [k] : []),
    ...priceKeys(x),
  ]);
}
