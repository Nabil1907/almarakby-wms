import { INestApplication } from '@nestjs/common';
import Decimal from 'decimal.js';
import { HtmlPdfRenderer } from '../src/modules/documents/html-pdf-renderer';
import { DocumentPdfService } from '../src/modules/documents/document-pdf.service';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

/** What the fabric screens need from the server, and the ways a fabric paper used to go wrong. */
describe('fabric screens (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let owner: Awaited<ReturnType<typeof login>>;
  let approver: Awaited<ReturnType<typeof login>>;
  let world: Awaited<ReturnType<typeof stockWorld>>;

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    owner = await login(app, 'owner');
    const second = await makeUser(h.prisma, { role: 'owner' });
    await app.get(PermissionService).invalidateAll();
    approver = await login(app, second.username, second.password);
    world = await stockWorld(h.prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  const LIVE = new Date('2020-01-01');
  const get = async (path: string) =>
    (await http(app).get(path).set(owner.auth).expect(200)).body as never as Record<string, never> &
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      any;
  const post = (path: string, body: object = {}) => http(app).post(path).set(owner.auth).send(body);
  const decide = (path: string, id: string, decision = 'APPROVED') =>
    http(app).post(`/${path}/${id}/decide`).set(approver.auth).send({ decision }).expect(200);
  async function roll(itemId: string, warehouseId: string, length: string, customerId?: string) {
    const doc = await world.doc('RECEIPT');
    const [r] = await h.tx(() =>
      h.engine.receiveRolls({
        documentId: doc.id,
        warehouseId,
        itemId,
        ownerCustomerId: customerId,
        rolls: [{ actualLength: new Decimal(length) }],
        userId: world.userId,
      }),
    );
    return { ...r, documentId: doc.id };
  }
  const openSeries = async (over: object = {}) =>
    (await post('/series', { factoryId: world.f1.id, ...over }).expect(201)).body as {
      id: string;
      displayNo: string;
    };
  async function cut(
    seriesId: string,
    warehouseId: string,
    line: { itemId: string; rollId?: string; length?: string; qty?: string },
  ) {
    const res = await post('/fabric-issues', {
      factoryId: world.f1.id,
      warehouseId,
      kind: 'TO_CUTTING',
      seriesId,
      lines: [line],
    }).expect(201);
    await decide('fabric-issues', res.body.id);
    return res.body.id as string;
  }
  const giveBack = (seriesId: string, warehouseId: string, itemId: string, actualLength: string) =>
    post('/cutting-returns', {
      factoryId: world.f1.id,
      warehouseId,
      seriesId,
      lines: [{ itemId, rolls: [{ actualLength }] }],
    });

  it('a series shows the fabric still on the cutting floor, and metres with decimals can be written off to close it', async () => {
    const item = await world.item('fabric');
    const wh = await world.warehouse('FABRIC', LIVE, 'FS1');
    const r = await roll(item.id, wh.id, '60.5');
    const s = await openSeries();
    await cut(s.id, wh.id, { itemId: item.id, rollId: r.id });

    const before = await get(`/series/${s.id}`);
    expect(before.fabric).toHaveLength(1);
    expect(before.fabric[0]).toMatchObject({ issued: '60.500', outstanding: '60.500' });
    expect(before.fabric[0].item.code).toBe(item.code);

    await giveBack(s.id, wh.id, item.id, '20').expect(201);
    const write = (reason: string, qty: number) =>
      post(`/series/${s.id}/variances`, { itemId: item.id, reason, qty });
    await write('CUTTING_WASTE', 1.5).expect(400); // pieces stay whole
    await write('FABRIC_CONSUMED', 41).expect(400); // more than is there
    await write('FABRIC_CONSUMED', 40.5).expect(200);
    expect((await get(`/series/${s.id}`)).fabric[0].outstanding).toBe('0.000');
    await post(`/series/${s.id}/close`).expect(200);
  });

  it('"still in production" stops blocking a series once the pieces have arrived', async () => {
    const style = await world.item('finished');
    const item = await h.prisma.item.create({
      data: {
        code: `${style.code}-48`,
        baseId: style.baseId,
        parentItemId: style.id,
        size: '48',
        variantNameAr: 'لون 48',
        variantNameEn: 'Colour 48',
        searchText: style.searchText,
      },
    });
    const wh = await world.warehouse('FINISHED', LIVE, 'FS8');
    const s = await openSeries({ plan: [{ itemId: item.id, plannedQty: 10 }] });
    const receive = (qty: string) =>
      post('/finished/receipts', {
        factoryId: world.f1.id,
        warehouseId: wh.id,
        seriesId: s.id,
        lines: [{ itemId: item.id, qty }],
      }).expect(201);
    await receive('6');
    await post(`/series/${s.id}/variances`, {
      itemId: item.id,
      reason: 'STILL_IN_PRODUCTION',
      qty: 4,
    }).expect(200);
    const blocked = await post(`/series/${s.id}/close`).expect(400);
    expect(blocked.body.code).toBe('STILL_IN_PRODUCTION');
    await receive('4');
    await post(`/series/${s.id}/close`).expect(200);
  });

  it('no more fabric comes back from cutting than went there', async () => {
    const item = await world.item('fabric');
    const wh = await world.warehouse('FABRIC', LIVE, 'FS2');
    const r = await roll(item.id, wh.id, '30');
    const s = await openSeries();
    await cut(s.id, wh.id, { itemId: item.id, rollId: r.id });
    const res = await giveBack(s.id, wh.id, item.id, '31').expect(400);
    expect(res.body.code).toBe('MORE_THAN_ON_FLOOR');
    await giveBack(s.id, wh.id, (await world.item('fabric')).id, '1').expect(400);
    await giveBack(s.id, wh.id, item.id, '30').expect(201);
  });

  it("a customer's leftovers stay the customer's, and count again as remaining on the order", async () => {
    const customer = await world.customer();
    const item = await world.item('fabric');
    const wh = await world.warehouse('CUSTOMER_MATERIAL', LIVE, 'FS3');
    const order = (
      await post('/customer-fabric-orders', {
        factoryId: world.f1.id,
        customerId: customer.id,
        lines: [{ itemId: item.id }],
      }).expect(201)
    ).body as { id: string; displayNo: string };
    const r = await roll(item.id, wh.id, '50', customer.id);
    await h.prisma.document.update({
      where: { id: r.documentId },
      data: { customerFabricOrderId: order.id, status: 'POSTED' },
    });
    await h.prisma.documentLine.create({
      data: { documentId: r.documentId, lineNo: 1, itemId: item.id, qtyActual: 50 },
    });
    const s = await openSeries({ customerFabricOrderId: order.id });
    expect(s.displayNo).toBe(order.displayNo);
    // The issue names only the series; the order is known from it.
    await cut(s.id, wh.id, { itemId: item.id, rollId: r.id });
    const back = await giveBack(s.id, wh.id, item.id, '12.5').expect(201);

    const leftover = await h.prisma.roll.findFirstOrThrow({
      where: { receiptDocumentId: back.body.id },
    });
    expect(leftover.ownerCustomerId).toBe(customer.id);
    const line = (await get(`/customer-fabric-orders/${order.id}`)).lines[0];
    expect(line).toMatchObject({
      received: '50.000',
      issuedToCutting: '50.000',
      returnedFromCutting: '12.500',
      remaining: '12.500',
    });
    expect(line.item.base.category.code).toBe('FABRIC');

    await post(`/customer-fabric-orders/${order.id}/close`).expect(200);
    await post(`/customer-fabric-orders/${order.id}/close`).expect(400);
    expect(
      await h.prisma.auditLog.count({
        where: { entityId: order.id, action: 'fabric_orders.manage' },
      }),
    ).toBe(2);
  });

  it('a cutting return, a reclassification and a customer order print in one plain layout, without values', async () => {
    const customer = await world.customer();
    const item = await world.item('fabric');
    const right = await world.item('fabric');
    const wh = await world.warehouse('FABRIC', LIVE, 'FSP');
    const r = await roll(item.id, wh.id, '10');
    const s = await openSeries();
    await cut(s.id, wh.id, { itemId: item.id, rollId: r.id });
    const back = (await giveBack(s.id, wh.id, item.id, '4.125').expect(201)).body;
    const wrong = await roll(item.id, wh.id, '9');
    const rec = (
      await post('/reclassifications', {
        factoryId: world.f1.id,
        warehouseId: wh.id,
        lines: [{ fromItemId: item.id, toItemId: right.id, rollId: wrong.id }],
      }).expect(201)
    ).body;
    const order = (
      await post('/customer-fabric-orders', {
        factoryId: world.f1.id,
        customerId: customer.id,
        lines: [{ itemId: item.id, expectedMeters: '50', supplierColorNo: 'S-77' }],
      }).expect(201)
    ).body;

    const renderer = app.get(HtmlPdfRenderer);
    let html = '';
    const render = jest.spyOn(renderer, 'renderPdf').mockImplementation((name, data) => {
      html = renderer.buildHtml(name, data);
      return Promise.resolve(Buffer.from('x'));
    });
    const print = async (path: string) => {
      await http(app).get(`${path}/pdf`).set(owner.auth).expect(200);
      expect(html).not.toMatch(/ج\.م|EGP/);
      return html;
    };
    const has = (page: string, texts: string[]) => {
      for (const text of texts) expect(page).toContain(text);
    };
    const made = await h.prisma.stockMovement.findFirstOrThrow({
      where: { documentId: back.id },
      include: { roll: true },
    });
    has(await print(`/cutting-returns/${back.id}`), [
      made.roll!.code,
      back.docNo,
      s.displayNo,
      item.code,
      '4.125 ',
    ]);
    has(await print(`/reclassifications/${rec.id}`), [
      rec.docNo,
      item.code,
      right.code,
      wrong.code,
      '9 ',
      'في انتظار الاعتماد',
    ]);
    await decide('reclassifications', rec.id);
    has(await print(`/reclassifications/${rec.id}`), ['9 ', 'مرحّل']);
    has(await print(`/customer-fabric-orders/${order.id}`), [
      order.displayNo,
      customer.nameAr,
      'S-77',
      '50 ',
    ]);
    // Whoever cannot open the paper cannot print it.
    const accountant = await login(app, 'acct');
    for (const path of [`/cutting-returns/${back.id}`, `/customer-fabric-orders/${order.id}`])
      await http(app).get(`${path}/pdf`).set(accountant.auth).expect(403);
    render.mockRestore();
  });

  it('cutting returns and reclassifications can be listed', async () => {
    const item = await world.item('fabric');
    const wh = await world.warehouse('FABRIC', LIVE, 'FS4');
    const r = await roll(item.id, wh.id, '10');
    const s = await openSeries();
    await cut(s.id, wh.id, { itemId: item.id, rollId: r.id });
    const back = await giveBack(s.id, wh.id, item.id, '4').expect(201);
    const list = await get(`/cutting-returns?seriesId=${s.id}`);
    expect(list.items.map((d: { id: string }) => d.id)).toEqual([back.body.id]);
    expect(list.items[0].docNo).toBe(back.body.docNo);

    const other = await roll(item.id, wh.id, '9');
    const rec = await post('/reclassifications', {
      factoryId: world.f1.id,
      warehouseId: wh.id,
      lines: [{ fromItemId: item.id, toItemId: (await world.item('fabric')).id, rollId: other.id }],
    }).expect(201);
    const refused = await decide('reclassifications', rec.body.id, 'REJECTED');
    expect(refused.body.status).toBe('REJECTED');
    const recs = await get('/reclassifications?status=REJECTED');
    expect(recs.items.map((d: { id: string }) => d.id)).toContain(rec.body.id);
  });

  it("unclassified fabric in a customer store becomes the customer's when its code is known", async () => {
    const customer = await world.customer();
    const from = await world.item('fabric');
    const to = await world.item('fabric');
    await h.prisma.item.update({ where: { id: to.id }, data: { customerId: customer.id } });
    const wh = await world.warehouse('CUSTOMER_MATERIAL', LIVE, 'FS5');
    const unknown = await world.customer();
    const r = await roll(from.id, wh.id, '18', unknown.id);
    const rec = await post('/reclassifications', {
      factoryId: world.f1.id,
      warehouseId: wh.id,
      lines: [{ fromItemId: from.id, toItemId: to.id, rollId: r.id }],
    }).expect(201);
    await decide('reclassifications', rec.body.id);
    const now = await h.prisma.roll.findFirstOrThrow({ where: { itemId: to.id } });
    expect(now.ownerCustomerId).toBe(customer.id);
  });

  it('a whole roll sent back to a supplier keeps its length on the paper', async () => {
    const item = await world.item('fabric');
    const wh = await world.warehouse('FABRIC', LIVE, 'FS6');
    const supplier = await h.prisma.supplier.create({
      data: { nameAr: 'مورد شاشات', searchText: 'fs-supplier' },
    });
    const r = await roll(item.id, wh.id, '25');
    const ret = await post('/supplier-returns', {
      factoryId: world.f1.id,
      warehouseId: wh.id,
      supplierId: supplier.id,
      lines: [{ itemId: item.id, rollId: r.id, reason: 'DEFECT' }],
    }).expect(201);
    const posted = await decide('supplier-returns', ret.body.id);
    expect(Number(posted.body.lines[0].rolls[0].actualLength)).toBe(25);

    const print = jest.spyOn(app.get(DocumentPdfService), 'renderSupplierReturn');
    print.mockResolvedValue(Buffer.from('%PDF'));
    await http(app).get(`/supplier-returns/${ret.body.id}/pdf`).set(owner.auth).expect(200);
    expect(print.mock.calls[0][0].lines[0]).toMatchObject({
      rolls: [25],
      totalMeters: 25,
      reason: 'عيب في القماش',
      unit: { code: 'M' },
    });
    // The approved label of a fabric paper; "المخزن النهائي" is the finished goods store's.
    expect(print.mock.calls[0][0].copies[0].labelAr).toBe('الأصل - المخزن');
    print.mockRestore();
    const admin = await login(app, 'admin');
    const log = (await http(app).get('/audit?entityType=Document').set(admin.auth).expect(200))
      .body;
    const mine = log.items.filter((r: { entityId: string }) => r.entityId === ret.body.id);
    expect(mine.map((r: { action: string }) => r.action)).toContain('supplier_returns.print');
    expect(
      (await h.prisma.auditLog.findMany({ where: { entityId: ret.body.id } })).filter(
        (r) => r.action === 'supplier_returns.create' && JSON.stringify(r.after) === '{"pdf":true}',
      ),
    ).toHaveLength(0);
  });

  it('a fabric issue prints the unit and the fabric store label, and logs a print', async () => {
    const item = await world.item('fabric');
    const wh = await world.warehouse('FABRIC', LIVE, 'FS8');
    const r = await roll(item.id, wh.id, '12');
    const s = await openSeries();
    const print = jest.spyOn(app.get(DocumentPdfService), 'renderFabricIssue');
    print.mockResolvedValue(Buffer.from('%PDF'));
    const waiting = await post('/fabric-issues', {
      factoryId: world.f1.id,
      warehouseId: wh.id,
      kind: 'TO_CUTTING',
      seriesId: s.id,
      lines: [{ itemId: item.id, rollId: r.id }],
    }).expect(201);
    const id = waiting.body.id as string;
    await http(app).get(`/fabric-issues/${id}/pdf`).set(owner.auth).expect(200);
    // Before approval a whole roll prints the length it holds, not 0.
    expect(print.mock.calls[0][0].lines[0]).toMatchObject({ rolls: [12], totalMeters: 12 });
    print.mockClear();
    await decide('fabric-issues', id);
    const card = jest.spyOn(app.get(DocumentPdfService), 'renderSeriesCard');
    card.mockResolvedValue(Buffer.from('%PDF'));
    await http(app).get(`/fabric-issues/${id}/pdf`).set(owner.auth).expect(200);
    await http(app).get(`/series/${s.id}/pdf`).set(owner.auth).expect(200);
    expect(print.mock.calls[0][0].lines[0]).toMatchObject({ rolls: [12], unit: { code: 'M' } });
    expect(print.mock.calls[0][0].copies[0].labelAr).toBe('الأصل - المخزن');
    expect(card.mock.calls[0][0].lines[0].unit).toMatchObject({ code: 'M' });
    print.mockRestore();
    card.mockRestore();
    const rows = await h.prisma.auditLog.findMany({ where: { entityId: id } });
    expect(rows.filter((x) => x.action === 'fabric.issue.print')).toHaveLength(2);
  });

  it('company stock counted by quantity can be sold to a customer', async () => {
    const item = await world.item('accessory');
    const wh = await world.warehouse('ACCESSORY', LIVE, 'FS7');
    const doc = await world.doc('RECEIPT');
    await h.tx(() =>
      h.engine.receiveQty({
        documentId: doc.id,
        warehouseId: wh.id,
        itemId: item.id,
        qty: new Decimal(40),
        userId: world.userId,
      }),
    );
    const res = await post('/fabric-issues', {
      factoryId: world.f1.id,
      warehouseId: wh.id,
      kind: 'SOLD',
      customerId: (await world.customer()).id,
      lines: [{ itemId: item.id, qty: '15' }],
    }).expect(201);
    expect((await decide('fabric-issues', res.body.id)).body.status).toBe('POSTED');
  });

  it('an outside maker can be added, and the workshop list can be asked for makers only', async () => {
    const maker = await post('/workshops', { nameAr: 'مصنّع شاشات', kind: 'OUTSIDE_MAKER' }).expect(
      201,
    );
    const shop = await post('/workshops', { nameAr: 'ورشة شاشات' }).expect(201);
    const ids = (await get('/workshops?kind=OUTSIDE_MAKER&pageSize=200')).items.map(
      (w: { id: string }) => w.id,
    );
    expect(ids).toContain(maker.body.id);
    expect(ids).not.toContain(shop.body.id);
  });

  it('fabric waits to be classified before it is issued, and an outside maker lists only its own papers', async () => {
    const item = await world.item('fabric');
    const wh = await world.warehouse('FABRIC', LIVE, 'FS9');
    const makers = await Promise.all(
      ['أ', 'ب'].map(
        async (n) =>
          (await post('/workshops', { nameAr: `مصنّع ${n}`, kind: 'OUTSIDE_MAKER' }).expect(201))
            .body.id as string,
      ),
    );
    const send = (rollId: string, workshopId: string) =>
      post('/fabric-issues', {
        factoryId: world.f1.id,
        warehouseId: wh.id,
        kind: 'OUTSIDE_MAKER',
        workshopId,
        lines: [{ itemId: item.id, rollId }],
      });
    const unknown = await roll(item.id, wh.id, '10');
    await h.prisma.roll.update({ where: { id: unknown.id }, data: { ownerUnknown: true } });
    const refused = await send(unknown.id, makers[0]).expect(400);
    expect(refused.body.code).toBe('UNKNOWN_OWNER');

    const papers: string[] = [];
    for (const maker of makers)
      papers.push((await send((await roll(item.id, wh.id, '10')).id, maker).expect(201)).body.id);
    const list = await get(`/fabric-issues?workshopId=${makers[0]}`);
    expect(list.items.map((d: { id: string }) => d.id)).toEqual([papers[0]]);
  });

  it('pieces above the plan block a series until someone explains them, then it closes', async () => {
    const style = await world.item('finished');
    const item = await h.prisma.item.create({
      data: {
        code: `${style.code}-50`,
        baseId: style.baseId,
        parentItemId: style.id,
        size: '50',
        variantNameAr: 'لون 50',
        variantNameEn: 'Colour 50',
        searchText: style.searchText,
      },
    });
    const wh = await world.warehouse('FINISHED', LIVE, 'FS10');
    const s = await openSeries(); // opened without a plan, as from a fabric order
    await post('/finished/receipts', {
      factoryId: world.f1.id,
      warehouseId: wh.id,
      seriesId: s.id,
      lines: [{ itemId: item.id, qty: '5' }],
    }).expect(201);
    const left = async () => (await get(`/series/${s.id}`)).reconciliation[0].unexplained;
    const explain = (qty: number) =>
      post(`/series/${s.id}/variances`, { itemId: item.id, reason: 'OTHER', qty }).expect(200);
    expect(await left()).toBe(-5);
    await explain(2);
    expect(await left()).toBe(-3);
    expect((await post(`/series/${s.id}/close`).expect(400)).body.code).toBe(
      'UNEXPLAINED_DIFFERENCE',
    );
    await explain(3);
    expect(await left()).toBe(0);
    await post(`/series/${s.id}/close`).expect(200);
  });
});
