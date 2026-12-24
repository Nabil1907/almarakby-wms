import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { cairoDate } from '../src/common/cairo-time';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser, type LoggedIn } from './helpers';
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
    factoryId: w.f1.id,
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
    // Paid on the day of the receipt: the goods come first, so the balance never dips below nothing owed.
    expect(paid.lines.map((l: { kind: string; balance: string }) => [l.kind, l.balance])).toEqual([
      ['RECEIPT', '200.00'],
      ['PAYMENT', '50.00'],
    ]);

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

  it('an accountant of one factory sees and pays the accounts of that factory only', async () => {
    const f2 = await h.prisma.factory.findUniqueOrThrow({ where: { code: 'F2' } });
    const s = await supplier();
    await price(await receipt(s.id), '100');
    await post('owner', `/accounts/suppliers/${s.id}/payments`, payment()).expect(201);
    const inF2 = payment({ factoryId: f2.id, amount: '70' });
    await post('owner', `/accounts/suppliers/${s.id}/payments`, inF2).expect(201);
    const one = async (factoryId: string) => {
      const u = await makeUser(h.prisma, { role: 'accountant' });
      const row = await h.prisma.user.findUniqueOrThrow({ where: { username: u.username } });
      await h.prisma.userRole.updateMany({
        where: { userId: row.id },
        data: { scopeType: 'FACTORY', factoryId },
      });
      await app.get(PermissionService).invalidateAll();
      return login(app, u.username, u.password);
    };
    const [a, b] = [await one(w.f1.id), await one(f2.id)];
    const balances = async (who: LoggedIn) =>
      (await http(app).get(`/accounts/suppliers/${s.id}`).set(who.auth).expect(200)).body.balances;
    expect(await balances(a)).toEqual([
      { currencyCode: 'EGP', charged: '5000.00', paid: '1000.00', balance: '4000.00' },
    ]);
    expect(await balances(b)).toEqual([
      { currencyCode: 'EGP', charged: '0.00', paid: '70.00', balance: '-70.00' },
    ]);
    expect((await statement(s.id)).balances[0].balance).toBe('3930.00');
    const send = (path: string, body: object) => http(app).post(path).set(a.auth).send(body);
    await send(`/accounts/suppliers/${s.id}/payments`, payment({ factoryId: f2.id })).expect(403);
    await send(`/accounts/suppliers/payments/${inF2.id}/cancel`, { reason: 'test' }).expect(403);
    await send(`/accounts/suppliers/${s.id}/payments`, payment({ amount: '5' })).expect(201);
  });

  it('is for the owner, invoicing and the accountant only', async () => {
    const s = await supplier();
    await get('owner', '/accounts/suppliers').expect(200);
    const paid = payment();
    await post('owner', `/accounts/suppliers/${s.id}/payments`, paid).expect(201);
    for (const who of ['mohamed', 'keeper1', 'gamal'] as const) {
      await get(who, '/accounts/suppliers').expect(403);
      await get(who, `/accounts/suppliers/${s.id}`).expect(403);
      await post(who, `/accounts/suppliers/${s.id}/payments`, payment()).expect(403);
      await post(who, `/accounts/suppliers/payments/${paid.id}/cancel`, { reason: 'test' }).expect(
        403,
      );
    }
  });

  describe('customer accounts', () => {
    const turn = (on: boolean) =>
      h.prisma.setting.upsert({
        where: { key: 'customerAccounts.enabled' },
        create: { key: 'customerAccounts.enabled', value: on },
        update: { value: on },
      });
    const account = async (id: string) =>
      (await get('acct', `/accounts/customers/${id}`).expect(200)).body;
    afterAll(() => turn(false));

    /** 10 m of fabric sold at 100 a metre and invoiced. */
    async function sale(customerId: string, invoiced = true) {
      const item = await w.item('fabric');
      const wh = await w.warehouse('FABRIC', undefined, randomUUID().slice(0, 5));
      const issue = await w.doc('FABRIC_ISSUE', new Date());
      await h.prisma.document.update({ where: { id: issue.id }, data: { customerId } });
      const line = await h.prisma.documentLine.create({
        data: { documentId: issue.id, lineNo: 1, itemId: item.id, qtyActual: 10 },
      });
      const invoice = invoiced
        ? await h.prisma.salesInvoice.create({
            data: {
              year: issue.year,
              number: issue.number,
              issueDocumentId: issue.id,
              customerId,
              status: 'POSTED',
              createdById: w.userId,
              lines: {
                create: { lineNo: 1, itemId: item.id, qty: 10, unitPrice: 100, lineTotal: 1000 },
              },
            },
          })
        : null;
      return { item, wh, line, invoice };
    }
    async function bringBack(customerId: string, s: Awaited<ReturnType<typeof sale>>, qty: string) {
      const doc = await w.doc('CUSTOMER_RETURN', new Date());
      await h.prisma.document.update({ where: { id: doc.id }, data: { customerId } });
      const line = await h.prisma.documentLine.create({
        data: { documentId: doc.id, lineNo: 1, itemId: s.item.id, sourceLineId: s.line.id },
      });
      await h.prisma.stockMovement.create({
        data: {
          documentId: doc.id,
          documentLineId: line.id,
          itemId: s.item.id,
          warehouseId: s.wh.id,
          qty,
          movementType: 'RETURN_IN',
          createdById: w.userId,
        },
      });
    }

    it('is off until it is switched on, and says so', async () => {
      await turn(false);
      expect((await get('acct', '/accounts/features').expect(200)).body).toEqual({
        customers: false,
      });
      const c = await w.customer();
      for (const path of ['/accounts/customers', `/accounts/customers/${c.id}`])
        expect((await get('owner', path).expect(409)).body.code).toBe('CUSTOMER_ACCOUNTS_OFF');
      await post('owner', `/accounts/customers/${c.id}/payments`, payment()).expect(409);
      // Suppliers do not depend on it.
      await get('owner', '/accounts/suppliers').expect(200);
    });

    it('owes the invoice, less what came back at the invoice price, less what was paid', async () => {
      await turn(true);
      const c = await w.customer();
      const s = await sale(c.id);
      await bringBack(c.id, s, '3');
      await post('acct', `/accounts/customers/${c.id}/payments`, payment({ amount: '250' })).expect(
        201,
      );
      const st = await account(c.id);
      expect(st.balances).toEqual([
        { currencyCode: 'EGP', charged: '700.00', paid: '250.00', balance: '450.00' },
      ]);
      expect(st.lines.map((l: { kind: string; amount: string }) => [l.kind, l.amount])).toEqual(
        expect.arrayContaining([
          ['INVOICE', '1000.00'],
          ['CUSTOMER_RETURN', '-300.00'],
          ['PAYMENT', '-250.00'],
        ]),
      );
      // The return is credited here only: the invoice is what it was.
      const lines = await h.prisma.salesInvoiceLine.findMany({
        where: { salesInvoiceId: s.invoice!.id },
      });
      expect(lines.map((l) => l.lineTotal.toFixed(2))).toEqual(['1000.00']);
    });

    it('a cancelled invoice is not owed, and a return of goods never invoiced has no price', async () => {
      await turn(true);
      const c = await w.customer();
      const s = await sale(c.id);
      await h.prisma.salesInvoice.update({
        where: { id: s.invoice!.id },
        data: { status: 'CANCELLED' },
      });
      await bringBack(c.id, await sale(c.id, false), '2');
      const st = await account(c.id);
      expect(st.balances).toEqual([]);
      expect(st.lines).toHaveLength(1);
      expect(st.lines[0]).toMatchObject({ kind: 'CUSTOMER_RETURN', amount: null });
    });

    it('takes pounds only, and a supplier payment is not cancelled through a customer', async () => {
      await turn(true);
      const c = await w.customer();
      const usdPay = payment({ currencyCode: 'USD', exchangeRate: '50' });
      const r = await post('owner', `/accounts/customers/${c.id}/payments`, usdPay).expect(400);
      expect(r.body.code).toBe('POUNDS_ONLY');
      const s = await supplier();
      const p = payment();
      await post('owner', `/accounts/suppliers/${s.id}/payments`, p).expect(201);
      await post('owner', `/accounts/customers/payments/${p.id}/cancel`, { reason: 'test' }).expect(
        404,
      );
      for (const who of ['mohamed', 'keeper1', 'gamal'] as const)
        await get(who, `/accounts/customers/${c.id}`).expect(403);
    });
  });
});
