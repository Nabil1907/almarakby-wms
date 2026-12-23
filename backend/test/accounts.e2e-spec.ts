import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { cairoDate } from '../src/common/cairo-time';
import { http, login, type LoggedIn } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

/** What is owed to each supplier: from the priced receipts, less returns and payments. */
describe('supplier accounts (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let w: Awaited<ReturnType<typeof stockWorld>>;
  const as = {} as Record<'owner' | 'mohamed' | 'acct' | 'keeper1' | 'gamal', LoggedIn>;
  type Who = keyof typeof as;
  const get = (who: Who, path: string) => http(app).get(path).set(as[who].auth);
  const post = (who: Who, path: string, body: object = {}) =>
    http(app).post(path).set(as[who].auth).send(body);

  const supplier = () =>
    h.prisma.supplier.create({
      data: { nameAr: `مورد ${randomUUID().slice(0, 6)}`, searchText: `acc${randomUUID()}` },
    });

  /** A posted receipt of one 50 m roll from the supplier, without a price. */
  async function receipt(supplierId: string) {
    const [item, wh, doc] = [
      await w.item('fabric'),
      await w.warehouse('FABRIC', undefined, randomUUID().slice(0, 5)),
      await w.doc('RECEIPT', new Date()),
    ];
    await h.prisma.document.update({
      where: { id: doc.id },
      data: { supplierId, warehouseId: wh.id },
    });
    const line = await h.prisma.documentLine.create({
      data: { documentId: doc.id, lineNo: 1, itemId: item.id },
    });
    const [roll] = await h.tx(async () =>
      h.engine.receiveRolls({
        documentId: doc.id,
        userId: w.userId,
        warehouseId: wh.id,
        itemId: item.id,
        rolls: [{ actualLength: '50' }],
      }),
    );
    await h.prisma.documentLineRoll.create({ data: { lineId: line.id, rollId: roll.id } });
    return { id: doc.id, item, wh, roll };
  }
  const price = (r: { id: string; item: { id: string } }, unit: string, extra: object = {}) =>
    post('owner', `/pricing/receipts/${r.id}`, {
      ...extra,
      lines: [{ itemId: r.item.id, unitPricePurchaseUnit: unit }],
    }).expect(200);
  const usd = { currencyCode: 'USD', exchangeRate: '50' };
  const payment = (extra: object = {}) => ({
    id: randomUUID(),
    kind: 'PAYMENT',
    method: 'BANK',
    currencyCode: 'EGP',
    amount: '1000',
    paidOn: cairoDate(new Date()),
    ...extra,
  });
  const statement = async (id: string) =>
    (await get('acct', `/accounts/suppliers/${id}`).expect(200)).body;

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    w = await stockWorld(h.prisma);
    for (const who of ['owner', 'mohamed', 'acct', 'keeper1', 'gamal'] as const)
      as[who] = await login(app, who);
  });
  afterAll(() => app.close());

  it('owes a receipt at its price, each currency by itself, without shipping and customs', async () => {
    const s = await supplier();
    const [a, b, c] = [await receipt(s.id), await receipt(s.id), await receipt(s.id)];
    await price(a, '100', { landed: { shippingEgp: '900', customsEgp: '0', method: 'BY_VALUE' } });
    await price(b, '4', usd);
    const st = await statement(s.id);
    expect(st.balances).toEqual(
      expect.arrayContaining([
        { currencyCode: 'EGP', charged: '5000.00', paid: '0.00', balance: '5000.00' },
        { currencyCode: 'USD', charged: '200.00', paid: '0.00', balance: '200.00' },
      ]),
    );
    // The third has no price yet: it is shown, and counted as missing, never as nothing owed.
    expect(st.lines.find((l: { id: string }) => l.id === c.id)).toMatchObject({ amount: null });
    const row = (
      await get('acct', `/accounts/suppliers?q=${encodeURIComponent(s.searchText)}`).expect(200)
    ).body.items;
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ id: s.id, unpriced: 1 });
  });

  it('a payment lowers its own currency, sending it twice records it once, cancelling brings it back', async () => {
    const s = await supplier();
    await price(await receipt(s.id), '4', usd);
    const p = payment({ currencyCode: 'USD', exchangeRate: '51', amount: '150' });
    await post('acct', `/accounts/suppliers/${s.id}/payments`, p).expect(201);
    await post('acct', `/accounts/suppliers/${s.id}/payments`, p).expect(201);
    await post('acct', `/accounts/suppliers/${s.id}/payments`, { ...p, amount: '15' }).expect(409);
    const paid = await statement(s.id);
    expect(paid.balances).toEqual([
      { currencyCode: 'USD', charged: '200.00', paid: '150.00', balance: '50.00' },
    ]);
    expect(paid.lines.at(-1)).toMatchObject({ balance: '50.00' });

    await post('acct', `/accounts/suppliers/payments/${p.id}/cancel`, { reason: '' }).expect(400);
    const cancel = { reason: 'اتسجلت غلط' };
    await post('acct', `/accounts/suppliers/payments/${p.id}/cancel`, cancel).expect(200);
    await post('acct', `/accounts/suppliers/payments/${p.id}/cancel`, cancel).expect(409);
    const back = await statement(s.id);
    expect(back.balances[0]).toMatchObject({ balance: '200.00' });
    expect(back.cancelled).toHaveLength(1);
    expect(back.cancelled[0]).toMatchObject({ amount: '150.00', reason: cancel.reason });
    const audits = await h.prisma.auditLog.findMany({
      where: { entityType: 'AccountPayment', entityId: p.id, result: 'SUCCESS' },
    });
    expect(audits).toHaveLength(2);
  });

  it('goods sent back come off at what they were bought for', async () => {
    const s = await supplier();
    const r = await receipt(s.id);
    await price(r, '4', usd);
    const doc = await w.doc('SUPPLIER_RETURN', new Date());
    await h.prisma.document.update({
      where: { id: doc.id },
      data: { supplierId: s.id, warehouseId: r.wh.id },
    });
    await h.tx(async () =>
      h.engine.consumeRoll({
        type: 'RETURN_OUT',
        documentId: doc.id,
        userId: w.userId,
        rollId: r.roll.id,
        length: '10',
      }),
    );
    const st = await statement(s.id);
    expect(st.balances).toEqual([
      { currencyCode: 'USD', charged: '160.00', paid: '0.00', balance: '160.00' },
    ]);
    expect(st.lines.at(-1)).toMatchObject({ kind: 'SUPPLIER_RETURN', amount: '-40.00' });
  });

  it('refuses a zero, a future day, a day that does not exist, and a foreign payment without its rate', async () => {
    const s = await supplier();
    const code = async (extra: object) =>
      (await post('owner', `/accounts/suppliers/${s.id}/payments`, payment(extra)).expect(400)).body
        .code;
    expect(await code({ amount: '0' })).toBe('BAD_AMOUNT');
    expect(await code({ paidOn: '2999-01-01' })).toBe('FUTURE_DATE');
    expect(await code({ paidOn: '2026-02-30' })).toBe('BAD_DATE');
    expect(await code({ currencyCode: 'USD' })).toBe('RATE_REQUIRED');
    await code({ amount: '-5' });
    await post('owner', `/accounts/suppliers/${randomUUID()}/payments`, payment()).expect(404);
    expect((await statement(s.id)).lines).toEqual([]);
  });

  it('is for the owner, invoicing and the accountant only', async () => {
    const s = await supplier();
    await get('owner', '/accounts/suppliers').expect(200);
    for (const who of ['mohamed', 'keeper1', 'gamal'] as const) {
      await get(who, '/accounts/suppliers').expect(403);
      await get(who, `/accounts/suppliers/${s.id}`).expect(403);
      await post(who, `/accounts/suppliers/${s.id}/payments`, payment()).expect(403);
      await post(who, `/accounts/suppliers/payments/${randomUUID()}/cancel`, {
        reason: 'test',
      }).expect(403);
    }
  });
});
