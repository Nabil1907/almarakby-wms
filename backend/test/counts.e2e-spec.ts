import { INestApplication } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DocumentPdfService } from '../src/modules/documents/document-pdf.service';
import { PermissionService } from '../src/modules/rbac/permission.service';
import { http, login, makeUser } from './helpers';
import { harness, stockWorld, type Harness } from './stock-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** الجرد: blind, counted twice when it differs, and posted only by the owner. */
describe('stock counts (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  let owner: Awaited<ReturnType<typeof login>>;
  let keeper: Awaited<ReturnType<typeof login>>;
  let world: Awaited<ReturnType<typeof stockWorld>>;
  let n = 0;

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    const k = await makeUser(h.prisma, { role: 'storekeeper' });
    await app.get(PermissionService).invalidateAll();
    owner = await login(app, 'owner');
    keeper = await login(app, k.username, k.password);
    world = await stockWorld(h.prisma);
  });
  afterAll(() => app.close());

  type Who = typeof owner;
  const post = (who: Who, path: string, body: object = {}) =>
    http(app).post(path).set(who.auth).send(body);
  const get = async (who: Who, id: string): Promise<any> =>
    (await http(app).get(`/counts/${id}`).set(who.auth).expect(200)).body;
  const bal = async (itemId: string, warehouseId: string) =>
    Number(
      (
        await h.prisma.stockBalance.aggregate({
          where: { itemId, warehouseId },
          _sum: { qty: true },
        })
      )._sum.qty ?? 0,
    );
  const clean = async (warehouseId: string) =>
    expect((await h.integrity.check(warehouseId)).differences).toEqual([]);

  const buttons = async (qty: string) => {
    const wh = await world.warehouse('ACCESSORY', undefined, `C${++n}`);
    const item = await world.item('accessory');
    await receive(item.id, wh.id, qty);
    return { wh, item };
  };
  const receive = async (itemId: string, warehouseId: string, qty: string) => {
    const d = await world.doc('RECEIPT');
    return h.tx(() =>
      h.engine.receiveQty({
        documentId: d.id,
        itemId,
        warehouseId,
        qty,
        unitCostEgp: '2',
        userId: world.userId,
      }),
    );
  };
  const take = async (itemId: string, warehouseId: string, qty: string) => {
    const d = await world.doc('FINISHED_ISSUE');
    return h.tx(() =>
      h.engine.consumeQty({
        documentId: d.id,
        itemId,
        warehouseId,
        qty,
        type: 'SALE',
        userId: world.userId,
      }),
    );
  };
  const rolls = async (lengths: string[]) => {
    const wh = await world.warehouse('FABRIC', undefined, `C${++n}`);
    const item = await world.item('fabric');
    const d = await world.doc('RECEIPT');
    const made = await h.tx(() =>
      h.engine.receiveRolls({
        documentId: d.id,
        itemId: item.id,
        warehouseId: wh.id,
        rolls: lengths.map((l) => ({ actualLength: l, unitCostEgp: '10' })),
        userId: world.userId,
      }),
    );
    return { wh, item, made };
  };
  const open = async (warehouseId: string): Promise<any> =>
    (await post(keeper, '/counts', { warehouseId }).expect(201)).body;
  const send = (id: string, lines: object[], rollRows: object[] = []) =>
    post(keeper, `/counts/${id}/submit`, { lines, rolls: rollRows });

  it('is blind, asks for a second count, and posts only after the owner approves', async () => {
    const { wh, item } = await buttons('100');
    const c = await open(wh.id);
    expect(c.docNo).toMatch(/^F1-C-/);
    expect(JSON.stringify(c)).not.toMatch(/system(Qty|Length)"|difference|[:"]100(\.0+)?["},\]]/);
    const line = { lineId: c.lines[0].id };

    // Even the owner does not see it while it is being counted.
    expect((await get(owner, c.id)).lines[0].systemQty).toBeUndefined();
    await send(c.id, [{ ...line, countedQty: null }]).expect(400);

    const first = (await send(c.id, [{ ...line, countedQty: '90' }]).expect(200)).body;
    expect(first.again).toEqual({ lines: 1, moved: 0 });
    expect(first.count).toMatchObject({ status: 'DRAFT', round: 2 });
    expect(first.count.lines[0]).toMatchObject({ toCount: true, countedQty: null });

    const second = (await send(c.id, [{ ...line, countedQty: '90' }]).expect(200)).body;
    expect(second).toMatchObject({ again: null, count: { status: 'PENDING_APPROVAL' } });
    expect(second.count.lines[0].systemQty).toBeUndefined();
    expect(await bal(item.id, wh.id)).toBe(100);

    const seen = (await get(owner, c.id)).lines[0];
    expect(seen).toMatchObject({
      systemQty: '100.000',
      countedQty: '90.000',
      difference: '-10.000',
      differenceValueEgp: '-20.00',
    });
    const tasks = (await http(app).get('/me/tasks').set(owner.auth).expect(200)).body;
    expect(JSON.stringify(tasks)).toContain(c.id);

    await post(keeper, `/counts/${c.id}/decide`, { decision: 'APPROVED' }).expect(400);
    await post(owner, `/counts/${c.id}/decide`, { decision: 'APPROVED' }).expect(200);
    expect(await bal(item.id, wh.id)).toBe(90);
    await post(owner, `/counts/${c.id}/decide`, { decision: 'APPROVED' }).expect(409);
    await clean(wh.id);
  });

  it('a count that matches closes by itself and posts nothing', async () => {
    const { wh } = await buttons('7');
    const c = await open(wh.id);
    const res = (await send(c.id, [{ lineId: c.lines[0].id, countedQty: '7' }]).expect(200)).body;
    expect(res).toMatchObject({ again: null, count: { status: 'POSTED' } });
    expect(await h.prisma.stockMovement.count({ where: { documentId: c.id } })).toBe(0);
  });

  it('stock that moves while it is counted is counted again, and what moves later is not counted twice', async () => {
    const { wh, item } = await buttons('50');
    const c = await open(wh.id);
    const line = { lineId: c.lines[0].id };
    await take(item.id, wh.id, '5');
    // 50 is what was on the shelf before the 5 left: comparing it with either number would be wrong.
    const first = (await send(c.id, [{ ...line, countedQty: '50' }]).expect(200)).body;
    expect(first.again).toEqual({ lines: 1, moved: 1 });
    await send(c.id, [{ ...line, countedQty: '44' }]).expect(200);
    await receive(item.id, wh.id, '20'); // after the count, before the approval
    await take(item.id, wh.id, '3');
    await post(owner, `/counts/${c.id}/decide`, { decision: 'APPROVED' }).expect(200);
    expect(await bal(item.id, wh.id)).toBe(45 - 1 + 20 - 3);
    await clean(wh.id);
  });

  it('counts rolls: a missing one is lost, a measured one is corrected, one that left drops out', async () => {
    const { wh, item, made } = await rolls(['30', '40', '50', '60']);
    const c = await open(wh.id);
    const row = (code: string) => c.lines[0].rolls.find((r: any) => r.code === code).id as string;
    const [ok, short, missing, sold] = made.map((r) => row(r.code));
    const d = await world.doc('FABRIC_ISSUE');
    await h.tx(() =>
      h.engine.consumeRoll({
        documentId: d.id,
        rollId: made[3].id,
        type: 'SALE',
        userId: world.userId,
      }),
    );
    const counted = [
      { rowId: short, found: true, measuredLength: '38.5' },
      { rowId: missing, found: false },
    ];
    const first = (
      await send(
        c.id,
        [],
        [...counted, { rowId: ok, found: true }, { rowId: sold, found: true }],
      ).expect(200)
    ).body;
    expect(first.again).toEqual({ lines: 2, moved: 0 });
    expect(first.count.lines[0].rolls.find((r: any) => r.id === sold)).toMatchObject({
      moved: true,
    });
    await send(c.id, [], counted).expect(200);

    const seen = (await get(owner, c.id)).lines[0];
    expect(seen).toMatchObject({ difference: '-51.500', differenceValueEgp: '-515.00' });
    await post(owner, `/counts/${c.id}/decide`, { decision: 'APPROVED' }).expect(200);
    expect(await bal(item.id, wh.id)).toBe(68.5);
    const after = await h.prisma.roll.findMany({
      where: { itemId: item.id },
      orderBy: { code: 'asc' },
    });
    expect(after.map((r) => r.status)).toEqual(['AVAILABLE', 'AVAILABLE', 'LOST', 'SOLD']);
    await clean(wh.id);
  });

  it('a "missing" roll that is cut before the approval was there after all, and stays', async () => {
    const { wh, item, made } = await rolls(['30']);
    const c = await open(wh.id);
    const rows = [{ rowId: c.lines[0].rolls[0].id, found: false }];
    await send(c.id, [], rows).expect(200);
    await send(c.id, [], rows).expect(200);
    const d = await world.doc('FABRIC_ISSUE');
    await h.tx(() =>
      h.engine.consumeRoll({
        documentId: d.id,
        rollId: made[0].id,
        length: new Decimal(10),
        type: 'SALE',
        userId: world.userId,
      }),
    );
    const res = (await post(owner, `/counts/${c.id}/decide`, { decision: 'APPROVED' }).expect(200))
      .body;
    expect(res.skippedRolls).toEqual([made[0].code]);
    expect(await bal(item.id, wh.id)).toBe(20);
    await clean(wh.id);
  });

  it('the owner can ask for one more count, or refuse, and neither touches stock', async () => {
    const { wh, item } = await buttons('10');
    const c = await open(wh.id);
    const lines = [{ lineId: c.lines[0].id, countedQty: '12' }];
    await send(c.id, lines).expect(200);
    await send(c.id, lines).expect(200);
    await post(owner, `/counts/${c.id}/recount`, { reason: 'عدّوا تاني' }).expect(200);
    const back = await get(keeper, c.id);
    expect(back).toMatchObject({ status: 'DRAFT', round: 3 });
    expect(back.lines[0].countedQty).toBeNull();
    await send(c.id, lines).expect(200);
    await post(owner, `/counts/${c.id}/decide`, { decision: 'REJECTED', reason: 'لا' }).expect(200);
    expect(await bal(item.id, wh.id)).toBe(10);
    expect((await get(keeper, c.id)).status).toBe('REJECTED');
  });

  it('the same stock is never in two open counts, and an item that is not listed can be added', async () => {
    const { wh, item } = await buttons('10');
    const c = await open(wh.id);
    expect((await post(keeper, '/counts', { warehouseId: wh.id }).expect(409)).body.code).toBe(
      'COUNT_OVERLAP',
    );
    const extra = await world.item('accessory');
    const added = (await post(keeper, `/counts/${c.id}/items`, { itemId: extra.id }).expect(200))
      .body;
    expect(added.lines).toHaveLength(2);
    await post(keeper, `/counts/${c.id}/items`, { itemId: item.id }).expect(409);
    const lines = added.lines.map((l: any) => ({
      lineId: l.id,
      countedQty: l.item.id === extra.id ? '4' : '10',
    }));
    await send(c.id, lines).expect(200);
    await send(
      c.id,
      lines.filter((l: any) => l.countedQty === '4'),
    ).expect(200);
    await post(owner, `/counts/${c.id}/decide`, { decision: 'APPROVED' }).expect(200);
    expect(await bal(extra.id, wh.id)).toBe(4);
    await post(keeper, '/counts', { warehouseId: wh.id }).expect(201);
    await clean(wh.id);
  });

  it('prints an empty sheet with nothing from the system while the count is open', async () => {
    const { wh } = await buttons('123');
    const c = await open(wh.id);
    const render = jest
      .spyOn(app.get(DocumentPdfService), 'renderCount')
      .mockResolvedValue(Buffer.from('x'));
    await http(app).get(`/counts/${c.id}/pdf`).set(keeper.auth).expect(200);
    expect(render.mock.calls[0][0].lines[0]).toMatchObject({
      counted: null,
      system: null,
      difference: null,
    });
    render.mockRestore();
  });

  it('invoicing and strangers cannot open or read counts', async () => {
    const { wh } = await buttons('1');
    const c = await open(wh.id);
    const u = await makeUser(h.prisma, { role: 'invoicing' });
    await app.get(PermissionService).invalidateAll();
    const other = await login(app, u.username, u.password);
    await http(app).get(`/counts/${c.id}`).set(other.auth).expect(403);
    await post(other, '/counts', { warehouseId: wh.id }).expect(403);
    await http(app).get('/counts').set(other.auth).expect(403);
  });
});
