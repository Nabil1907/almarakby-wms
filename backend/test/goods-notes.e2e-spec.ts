import { INestApplication } from '@nestjs/common';
import { DocumentPdfService } from '../src/modules/documents/document-pdf.service';
import { HtmlPdfRenderer } from '../src/modules/documents/html-pdf-renderer';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

const LIVE = new Date('2020-01-01T00:00:00Z');
const PNG = Buffer.from('iVBORw0KGgo=', 'base64');

/** مرتجع العميل وإذن الهالك: written by the storekeeper, posted only by the owner. */
describe('customer returns and scrap (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let world: Awaited<ReturnType<typeof stockWorld>>;
  type Who = Awaited<ReturnType<typeof login>>;
  let owner: Who;
  let keeper: Who;
  let biller: Who;
  let accountant: Who;
  let n = 0;

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    const make = async (role: string) => makeUser(h.prisma, { role });
    const [k, b, a] = [
      await make('storekeeper'),
      await make('invoicing'),
      await make('accountant'),
    ];
    await app.get(PermissionService).invalidateAll();
    owner = await login(app, 'owner');
    keeper = await login(app, k.username, k.password);
    biller = await login(app, b.username, b.password);
    accountant = await login(app, a.username, a.password);
    world = await stockWorld(h.prisma);
  });
  afterAll(() => app.close());

  const post = (who: Who, path: string, body: object = {}) =>
    http(app).post(path).set(who.auth).send(body);
  const get = (who: Who, path: string) => http(app).get(path).set(who.auth);
  const decide = (path: string, id: string, decision = 'APPROVED') =>
    post(owner, `/${path}/${id}/decide`, { decision });
  const bal = async (itemId: string, warehouseId: string) =>
    Number(
      (
        await h.prisma.stockBalance.aggregate({
          where: { itemId, warehouseId },
          _sum: { qty: true },
        })
      )._sum.qty ?? 0,
    );
  const clean = async (...ids: string[]) => {
    for (const id of ids) expect((await h.integrity.check(id)).differences).toEqual([]);
  };
  const receiveQty = async (
    itemId: string,
    warehouseId: string,
    qty: string,
    cost: string | null,
  ) => {
    const d = await world.doc('RECEIPT');
    await h.tx(() =>
      h.engine.receiveQty({
        documentId: d.id,
        itemId,
        warehouseId,
        qty,
        unitCostEgp: cost,
        userId: world.userId,
      }),
    );
    return d;
  };
  const receiveRoll = async (
    itemId: string,
    warehouseId: string,
    length: string,
    ownerCustomerId: string | null = null,
  ) => {
    const d = await world.doc('RECEIPT');
    const [roll] = await h.tx(() =>
      h.engine.receiveRolls({
        documentId: d.id,
        itemId,
        warehouseId,
        ownerCustomerId,
        rolls: [{ actualLength: length, unitCostEgp: ownerCustomerId ? null : '10', lot: 'L1' }],
        userId: world.userId,
      }),
    );
    return roll;
  };

  /** 12 pieces sold out of two receipts of 10, at 100 and at an unknown cost. */
  const soldPieces = async () => {
    const wh = await world.warehouse('FINISHED', LIVE, `G${++n}`);
    const bin = await h.prisma.warehouse.update({
      where: { id: (await world.warehouse('FINISHED', LIVE, `D${n}`)).id },
      data: { isDamaged: true },
    });
    const parent = await world.item('finished');
    const item = await h.prisma.item.create({
      data: {
        code: `${parent.code}-50`,
        baseId: parent.baseId,
        parentItemId: parent.id,
        variantNameAr: '50',
        variantNameEn: '50',
        searchText: '50',
      },
    });
    await receiveQty(item.id, wh.id, '10', '100');
    const second = await receiveQty(item.id, wh.id, '10', null);
    const customer = await world.customer();
    const order = await h.prisma.salesOrder.create({
      data: {
        year: 3000 + Math.floor(Math.random() * 6000),
        number: Math.floor(Math.random() * 1e6),
        customerId: customer.id,
        createdById: world.userId,
      },
    });
    const issue = await world.doc('FINISHED_ISSUE');
    await h.prisma.document.update({
      where: { id: issue.id },
      data: { salesOrderId: order.id, warehouseId: wh.id },
    });
    const line = await h.prisma.documentLine.create({
      data: { documentId: issue.id, lineNo: 1, itemId: item.id, qtyActual: '12' },
    });
    await h.tx(() =>
      h.engine.consumeQty({
        documentId: issue.id,
        lineId: line.id,
        itemId: item.id,
        warehouseId: wh.id,
        qty: '12',
        type: 'SALE',
        userId: world.userId,
      }),
    );
    return { wh, bin, item, parent, issue, line, customer, second };
  };
  const bring = (
    s: { issue: { id: string }; line: { id: string } },
    warehouseId: string,
    qty: string,
  ) =>
    post(keeper, '/customer-returns', {
      issueDocumentId: s.issue.id,
      warehouseId,
      lines: [{ sourceLineId: s.line.id, qty, reason: 'WRONG_SIZE' }],
    });

  it('takes back what was sold, never more, at the cost it left with', async () => {
    const s = await soldPieces();
    const inv = (
      await post(biller, '/invoices', {
        issueDocumentId: s.issue.id,
        lines: [{ itemId: s.parent.id, unitPrice: '700' }],
      }).expect(201)
    ).body;
    const found = (
      await get(
        keeper,
        `/customer-returns/sold-issues?q=${encodeURIComponent(s.issue.number)}`,
      ).expect(200)
    ).body;
    expect(found.find((d: any) => d.id === s.issue.id)).toMatchObject({ invoiced: true });

    await bring(s, s.wh.id, '13').expect(400);
    await bring(s, s.wh.id, '1.5').expect(400);
    const r = (await bring(s, s.wh.id, '11').expect(201)).body;
    expect(r).toMatchObject({ status: 'PENDING_APPROVAL', customer: { id: s.customer.id } });
    // A storekeeper sees no value anywhere on it.
    expect(JSON.stringify(r)).not.toMatch(/ValueEgp|unitCostEgp":"|7700/);
    expect(await bal(s.item.id, s.wh.id)).toBe(8);
    // What waits for approval already counts.
    expect((await bring(s, s.wh.id, '2')).body.code).toBe('MORE_THAN_SOLD');
    const open = (await get(keeper, `/customer-returns/sold-issues/${s.issue.id}`).expect(200))
      .body;
    expect(open.lines[0]).toMatchObject({ sold: '12.000', returnable: '1.000' });

    await post(keeper, `/customer-returns/${r.id}/decide`, { decision: 'APPROVED' }).expect(400);
    await decide('customer-returns', r.id).expect(200);
    await decide('customer-returns', r.id).expect(409);
    expect(await bal(s.item.id, s.wh.id)).toBe(19);
    const seen = (await get(owner, `/customer-returns/${r.id}`).expect(200)).body;
    // One of the eleven came from the receipt that has no cost yet.
    expect(seen.value).toMatchObject({ salesValueEgp: '7700.00', costValueEgp: null });
    expect(
      (await get(biller, `/customer-returns/${r.id}`).expect(200)).body.value.salesValueEgp,
    ).toBe('7700.00');

    // The cost entered later on that receipt reaches the piece that came back.
    await h.tx(() =>
      h.engine.setCost({
        receiptDocumentId: s.second.id,
        costs: [{ itemId: s.item.id, unitCostEgp: '120' }],
        userId: world.userId,
      }),
    );
    expect((await get(owner, `/customer-returns/${r.id}`)).body.value.costValueEgp).toBe('1120.00');

    // The invoice stands, and the issue cannot be undone under the return.
    expect((await get(owner, `/invoices/${inv.id}`)).body.totalEgp).toBe('8400.00');
    await post(owner, `/invoices/${inv.id}/cancel`, { reason: 'اختبار' }).expect(201);
    const undo = await post(owner, `/finished/issues/${s.issue.id}/reverse`, { reason: 'x' });
    expect([undo.status, undo.body.code]).toEqual([400, 'HAS_RETURN']);
    await clean(s.wh.id);
  });

  it('a refused return leaves everything as it was and frees the quantity', async () => {
    const s = await soldPieces();
    const r = (await bring(s, s.wh.id, '12').expect(201)).body;
    await decide('customer-returns', r.id, 'REJECTED').expect(200);
    expect(await bal(s.item.id, s.wh.id)).toBe(8);
    await bring(s, s.wh.id, '12').expect(201);
  });

  it('damaged goods go to the damaged store, and nothing is sold from there', async () => {
    const s = await soldPieces();
    const r = (await bring(s, s.bin.id, '2').expect(201)).body;
    await decide('customer-returns', r.id).expect(200);
    expect(await bal(s.item.id, s.bin.id)).toBe(2);
    const d = await world.doc('FINISHED_ISSUE');
    await expect(
      h.tx(() =>
        h.engine.consumeQty({
          documentId: d.id,
          itemId: s.item.id,
          warehouseId: s.bin.id,
          qty: '1',
          type: 'SALE',
          userId: world.userId,
        }),
      ),
    ).rejects.toMatchObject({ response: { code: 'DAMAGED_STOCK' } });
    await clean(s.bin.id);
  });

  it('a piece of fabric comes back as a new roll with the cost of the one it was cut from', async () => {
    const wh = await world.warehouse('FABRIC', LIVE, `G${++n}`);
    const item = await world.item('fabric');
    const roll = await receiveRoll(item.id, wh.id, '30');
    const sale = (
      await post(keeper, '/fabric-issues', {
        factoryId: world.f1.id,
        warehouseId: wh.id,
        kind: 'SOLD',
        customerId: (await world.customer()).id,
        lines: [{ itemId: item.id, rollId: roll.id, length: '20' }],
      }).expect(201)
    ).body;
    await decide('fabric-issues', sale.id).expect(200);
    const line = (await get(keeper, `/customer-returns/sold-issues/${sale.id}`).expect(200)).body
      .lines[0];
    expect(line.rolls).toEqual([
      { rollId: roll.id, code: roll.code, sold: '20.000', returnable: '20.000' },
    ]);
    const bringBack = (length: string) =>
      post(keeper, '/customer-returns', {
        issueDocumentId: sale.id,
        warehouseId: wh.id,
        lines: [{ sourceLineId: line.id, sourceRollId: roll.id, length, reason: 'DEFECT' }],
      });
    const r = (await bringBack('12.5').expect(201)).body;
    expect((await bringBack('8')).body.code).toBe('MORE_THAN_SOLD');
    const done = (await decide('customer-returns', r.id).expect(200)).body;
    expect(done.value.costValueEgp).toBe('125.00');
    const back = await h.prisma.roll.findFirstOrThrow({ where: { originRollId: roll.id } });
    expect(back).toMatchObject({ status: 'AVAILABLE', lot: 'L1', warehouseId: wh.id });
    expect([Number(back.remainingLength), Number(back.unitCostEgp)]).toEqual([12.5, 10]);
    expect(await bal(item.id, wh.id)).toBe(22.5);
    await clean(wh.id);
  });

  const scrapped = async (customerId: string | null) => {
    const wh = await world.warehouse(customerId ? 'CUSTOMER_MATERIAL' : 'FABRIC', LIVE, `S${++n}`);
    const item = await world.item('fabric');
    const roll = await receiveRoll(item.id, wh.id, '30', customerId);
    const note = (
      await post(keeper, '/scrap', {
        warehouseId: wh.id,
        notes: 'ميّه من السقف',
        lines: [{ itemId: item.id, rollId: roll.id, length: '4', reason: 'WATER' }],
      }).expect(201)
    ).body;
    return { wh, item, roll, note };
  };
  const photo = (id: string) =>
    http(app)
      .post(`/documents/${id}/attachments`)
      .set(keeper.auth)
      .attach('file', PNG, { filename: 'damage.png', contentType: 'image/png' });

  it('scrap needs a photo and the owner, and its value is for the owner and the accountant', async () => {
    const { wh, item, note } = await scrapped(null);
    expect(note.status).toBe('PENDING_APPROVAL');
    expect(JSON.stringify(note)).not.toMatch(/ValueEgp|unitCostEgp":"/);
    expect((await decide('scrap', note.id)).body.code).toBe('PHOTO_REQUIRED');
    expect(await bal(item.id, wh.id)).toBe(30);
    await photo(note.id).expect(201);
    await post(keeper, `/scrap/${note.id}/decide`, { decision: 'APPROVED' }).expect(400);
    await decide('scrap', note.id).expect(200);
    expect(await bal(item.id, wh.id)).toBe(26);
    for (const who of [owner, accountant])
      expect((await get(who, `/scrap/${note.id}`).expect(200)).body.value.costValueEgp).toBe(
        '40.00',
      );
    expect(
      (await get(keeper, `/scrap/${note.id}`).expect(200)).body.value.costValueEgp,
    ).toBeUndefined();
    await get(biller, `/scrap/${note.id}`).expect(403);
    await clean(wh.id);
  });

  it("a customer's scrapped fabric keeps its owner on the paper, and is worth nothing to us", async () => {
    const customer = await world.customer();
    const { wh, note } = await scrapped(customer.id);
    await photo(note.id).expect(201);
    const done = (await decide('scrap', note.id).expect(200)).body;
    expect(done.lines[0].ownerCustomer.id).toBe(customer.id);
    expect(done.value.costValueEgp).toBe('0.00');
    const renderer = app.get(HtmlPdfRenderer);
    let html = '';
    const render = jest.spyOn(renderer, 'renderPdf').mockImplementation((name, data) => {
      html = renderer.buildHtml(name, data);
      return Promise.resolve(Buffer.from('x'));
    });
    await get(keeper, `/scrap/${note.id}/pdf`).expect(200);
    render.mockRestore();
    expect(app.get(DocumentPdfService)).toBeDefined();
    for (const text of [customer.nameAr, 'ميّه أو رطوبة', 'إذن هالك', '4 '])
      expect(html).toContain(text);
    await clean(wh.id);
  });

  it('refuses scrap that is not there', async () => {
    const { wh, item, roll } = await scrapped(null);
    const other = await world.warehouse('FABRIC', LIVE, `S${++n}`);
    const line = { itemId: item.id, rollId: roll.id, reason: 'TORN' };
    const send = (warehouseId: string, lines: object[]) =>
      post(keeper, '/scrap', { warehouseId, lines });
    await send(other.id, [line]).expect(404);
    await send(wh.id, [{ ...line, length: '31' }]).expect(400);
    await send(wh.id, [line, line]).expect(400);
    await send(wh.id, []).expect(400);
  });
});
