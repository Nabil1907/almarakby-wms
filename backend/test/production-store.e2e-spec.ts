import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ProductionIntegrityService } from '../src/modules/production/production-integrity.service';
import { createApp, http, login, makeUser, type LoggedIn } from './helpers';
import {
  productionWorld,
  type Person,
  type ProductionWorld,
  type TestModel,
} from './production-helpers';

interface Card {
  id: string;
  qty: number;
  waiting: number;
  sizes: { itemId: string; size: string; JACKET?: number; TROUSERS?: number }[];
  handovers: { id: string; qty: number }[];
  missing: object;
}

describe('PS-18 to PS-20: dressing and the store', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let w: ProductionWorld;
  let keeper: Person;
  let farKeeper: Person;
  let storeId: string;

  beforeAll(async () => {
    app = await createApp();
    w = await productionWorld(app, prisma);
    keeper = await w.person('storekeeper', 'F1');
    farKeeper = await w.person('storekeeper', 'F2');
    storeId = (await w.store()).id;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  /** The balances are the sum of the ledger after everything every test did. */
  afterEach(async () => {
    expect(await app.get(ProductionIntegrityService).check()).toEqual({
      ok: true,
      differences: [],
    });
  });

  /** A series with these jackets and trousers in dressing. */
  const dressed = async (
    jackets: Record<string, number>,
    trousers: Record<string, number> = jackets,
  ) => {
    const m = await w.model();
    const plan = Object.fromEntries(
      Object.keys(m.sizes)
        .map((s) => [s, Math.max(jackets[s] ?? 0, trousers[s] ?? 0)] as const)
        .filter(([, n]) => n > 0),
    );
    const s = await w.series([{ model: m, qty: plan }]);
    await w.start(s.id, m).expect(200);
    await w.move(s.id, m, 'JACKET', 1, 7, jackets, { note: 'تجربة' }).expect(200);
    await w.move(s.id, m, 'TROUSERS', 1, 7, trousers, { note: 'تجربة' }).expect(200);
    return { s, m };
  };
  const lines = (m: TestModel, qty: Record<string, number>) =>
    Object.entries(qty).map(([size, n]) => ({ itemId: m.sizes[size], qty: n }));
  const send = (
    seriesId: string,
    m: TestModel,
    qty: Record<string, number>,
    extra: object = {},
    who: LoggedIn = w.boss,
  ) =>
    w.post(
      '/to-store',
      {
        seriesId,
        itemId: m.id,
        warehouseId: storeId,
        clientRequestId: randomUUID(),
        lines: lines(m, qty),
        ...extra,
      },
      who,
    );
  const receive = (
    id: string,
    m: TestModel,
    qty: Record<string, number>,
    extra: object = {},
    who: LoggedIn = keeper,
  ) =>
    w.post(
      `/handovers/${id}/receive`,
      { clientRequestId: randomUUID(), lines: lines(m, qty), ...extra },
      who,
    );
  const dressing = async (seriesId: string) =>
    (await w.cardAt(seriesId, 7)) as unknown as Card | undefined;
  const stock = async (itemId: string) =>
    Number(
      (await prisma.stockBalance.findFirst({ where: { itemId, warehouseId: storeId } }))?.qty ?? 0,
    );
  const directly = (seriesId: string, itemId: string, qty = '1') =>
    http(app)
      .post('/finished/receipts')
      .set(w.manager.auth)
      .send({ factoryId: w.f.F1, warehouseId: storeId, seriesId, lines: [{ itemId, qty }] });
  const tasks = async (who: LoggedIn) =>
    (
      (await http(app).get('/me/tasks').set(who.auth).expect(200)).body as {
        type: string;
        documentId: string;
      }[]
    ).filter((t) => t.type === 'production.receive');

  describe('PS-18', () => {
    it('only whole suits, matched by size, can go to the store', async () => {
      const { s, m } = await dressed({ '48': 5, '50': 3 }, { '48': 2, '52': 4 });
      expect(await dressing(s.id)).toMatchObject({ qty: 2, missing: { JACKET: 4, TROUSERS: 6 } });
      for (const qty of [{ '48': 3 }, { '50': 1 }, { '52': 1 }])
        expect((await send(s.id, m, qty as never).expect(409)).body.code).toBe('QUANTITY_CHANGED');
      await send(s.id, m, { '48': 2 }).expect(200);
    });
  });

  describe('PS-19', () => {
    it('an exact count puts the suits in the stock, with one receipt and no other stock move', async () => {
      const { s, m } = await dressed({ '48': 4, '50': 6 });
      expect(
        await prisma.stockMovement.count({ where: { itemId: { in: Object.values(m.sizes) } } }),
      ).toBe(0);
      const sent = (await send(s.id, m, { '48': 4, '50': 5 }).expect(200)).body;
      expect(sent.cards[0]).toMatchObject({ qty: 1, waiting: 9, handovers: [{ qty: 9 }] });
      const id = sent.handover.id as string;

      const mine = (await w.get('/handovers', keeper).expect(200)).body as { id: string }[];
      expect(mine.map((h) => h.id)).toContain(id);
      expect((await tasks(keeper)).map((t) => t.documentId)).toContain(id);
      expect((await tasks(farKeeper)).map((t) => t.documentId)).not.toContain(id);

      const got = (await receive(id, m, { '48': 4, '50': 5 }, { paperSerialNo: '771' }).expect(200))
        .body;
      expect(got).toMatchObject({ status: 'CONFIRMED', receipt: { docNo: expect.any(String) } });
      const doc = await prisma.document.findUniqueOrThrow({
        where: { id: got.receipt.id },
        include: { lines: true },
      });
      expect(doc).toMatchObject({
        type: 'FINISHED_RECEIPT',
        status: 'POSTED',
        seriesId: s.id,
        paperSerialNo: '771',
      });
      expect(doc.lines.map((l) => Number(l.qtyActual)).sort()).toEqual([4, 5]);
      expect(await stock(m.sizes['50'])).toBe(5);
      expect(await dressing(s.id)).toMatchObject({ qty: 1, waiting: 0, handovers: [] });
      expect((await tasks(keeper)).map((t) => t.documentId)).not.toContain(id);
      // The card of production shows the way into the store.
      const card = (await w.get(`/cards/${s.id}/${m.id}`).expect(200)).body;
      expect(card.moves.filter((x: { kind: string }) => x.kind === 'TO_STORE')).toHaveLength(2);
    });

    it('a short count leaves the rest in dressing and tells the sender', async () => {
      const { s, m } = await dressed({ '48': 3, '50': 3 });
      const id = (await send(s.id, m, { '48': 3, '50': 3 }).expect(200)).body.handover.id;
      expect((await receive(id, m, { '48': 4, '50': 3 }).expect(400)).body.code).toBe('ABOVE_SENT');
      expect((await receive(id, m, { '48': 3 }).expect(400)).body.code).toBe('COUNT_ALL_SIZES');
      expect((await receive(id, m, { '48': 0, '50': 0 }).expect(400)).body.code).toBe(
        'NOTHING_COUNTED',
      );
      await receive(id, m, { '48': 2, '50': 0 }).expect(200);
      expect(await dressing(s.id)).toMatchObject({ qty: 4, waiting: 0 });
      expect([await stock(m.sizes['48']), await stock(m.sizes['50'])]).toEqual([2, 0]);
      const told = await prisma.notification.findFirst({
        where: { userId: w.boss.id, type: 'production.store_short' },
        orderBy: { createdAt: 'desc' },
      });
      expect(told?.payload).toMatchObject({ documentId: `${s.id}_${m.id}` });
    });

    it('the pieces that wait cannot be moved, ruined or sent again; the sender can cancel', async () => {
      const { s, m } = await dressed({ '48': 5 });
      const id = (await send(s.id, m, { '48': 3 }).expect(200)).body.handover.id;
      const back = (n: number) => w.move(s.id, m, 'JACKET', 7, 6, { '48': n }, { note: 'عيب' });
      expect((await back(3).expect(409)).body.code).toBe('WAITING_FOR_STORE');
      expect((await back(6).expect(409)).body.code).toBe('QUANTITY_CHANGED');
      expect((await send(s.id, m, { '48': 3 }).expect(409)).body.code).toBe('QUANTITY_CHANGED');
      const ruin = {
        seriesId: s.id,
        itemId: m.id,
        part: 'TROUSERS',
        stageId: w.stage(7),
        clientRequestId: randomUUID(),
        note: 'حرق',
        lines: lines(m, { '48': 3 }),
      };
      expect((await w.post('/waste', ruin).expect(409)).body.code).toBe('WAITING_FOR_STORE');
      const card = (await w.get(`/cards/${s.id}/${m.id}`).expect(200)).body;
      const arrival = card.moves.find((x: { kind: string }) => x.kind === 'FORWARD');
      expect(
        (await w.post(`/moves/${arrival.id}/undo`, { reason: 'غلط' }).expect(409)).body.code,
      ).toBe('WAITING_FOR_STORE');
      await back(2).expect(200);

      await w.post(`/handovers/${id}/cancel`, {}, w.next).expect(403);
      await w.post(`/handovers/${id}/cancel`, {}).expect(200);
      expect(await dressing(s.id)).toMatchObject({ qty: 3, waiting: 0 });
      expect((await receive(id, m, { '48': 3 }).expect(409)).body.code).toBe('HANDOVER_CLOSED');
      expect((await w.post(`/handovers/${id}/cancel`, {}).expect(409)).body.code).toBe(
        'HANDOVER_CLOSED',
      );
      // Whoever may undo anyone's moves may cancel for others too.
      const again = (await send(s.id, m, { '48': 1 }).expect(200)).body.handover.id;
      await w.post(`/handovers/${again}/cancel`, {}, w.manager).expect(200);
    });

    it('rules 2 and 3: the same press twice is one, and two at once never take the same suits', async () => {
      const { s, m } = await dressed({ '48': 4 });
      const press = { clientRequestId: randomUUID() };
      const [a, b] = await Promise.all([
        send(s.id, m, { '48': 4 }, press),
        send(s.id, m, { '48': 4 }, press),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.body.handover.id).toBe(b.body.handover.id);
      const id = a.body.handover.id;
      const count = { clientRequestId: randomUUID() };
      const both = await Promise.all([
        receive(id, m, { '48': 4 }, count),
        receive(id, m, { '48': 4 }, count),
      ]);
      expect(both.map((r) => r.status)).toEqual([200, 200]);
      expect(await stock(m.sizes['48'])).toBe(4);

      const two = await dressed({ '48': 4 });
      const race = await Promise.all([
        send(two.s.id, two.m, { '48': 3 }),
        send(two.s.id, two.m, { '48': 3 }),
      ]);
      expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('someone with both permissions does it in one step; a supervisor alone cannot', async () => {
      const { s, m } = await dressed({ '48': 2 });
      await send(s.id, m, { '48': 2 }, { receive: true }).expect(403);
      expect(await dressing(s.id)).toMatchObject({ qty: 2, waiting: 0 });
      const res = await send(
        s.id,
        m,
        { '48': 2 },
        { receive: true, paperSerialNo: '12' },
        w.manager,
      ).expect(200);
      expect(res.body).toMatchObject({ cards: [], handover: { status: 'CONFIRMED' } });
      expect(await stock(m.sizes['48'])).toBe(2);
    });

    it('a direct receipt is refused for a started model, and works for one that never started', async () => {
      const [a, b] = [await w.model(), await w.model()];
      const s = await w.series([
        { model: a, qty: { '48': 2 } },
        { model: b, qty: { '48': 2 } },
      ]);
      await w.start(s.id, a).expect(200);
      expect((await directly(s.id, a.sizes['48']).expect(400)).body.code).toBe(
        'SERIES_IN_PRODUCTION',
      );
      await directly(s.id, b.sizes['48'], '2').expect(201);
      expect(await stock(b.sizes['48'])).toBe(2);
      // Once the start is undone the model is received as before.
      const card = (await w.get(`/cards/${s.id}/${a.id}`).expect(200)).body;
      await w.post(`/moves/${card.moves[0].id}/undo`, { reason: 'غلط' }).expect(200);
      await directly(s.id, a.sizes['48']).expect(201);
    });

    it('of a start and a direct receipt at the same moment, only one succeeds', async () => {
      const m = await w.model();
      const s = await w.series([{ model: m, qty: { '48': 2 } }]);
      const [started, received] = await Promise.all([
        w.start(s.id, m),
        directly(s.id, m.sizes['48']),
      ]);
      expect([started.status === 200, received.status === 201].filter(Boolean)).toHaveLength(1);
    });

    it('reversing the receipt takes the suits back to dressing and out of the stock', async () => {
      const { s, m } = await dressed({ '48': 3 });
      const id = (await send(s.id, m, { '48': 3 }).expect(200)).body.handover.id;
      const got = (await receive(id, m, { '48': 3 }).expect(200)).body;
      expect(await dressing(s.id)).toBeUndefined();
      const moves = (await w.get(`/cards/${s.id}/${m.id}`).expect(200)).body.moves;
      const out = moves.find((x: { kind: string }) => x.kind === 'TO_STORE');
      expect(out.canUndo).toBe(false);
      expect(
        (await w.post(`/moves/${out.id}/undo`, { reason: 'غلط' }, w.manager).expect(400)).body.code,
      ).toBe('UNDO_FROM_RECEIPT');

      const reverse = () =>
        http(app)
          .post(`/finished/receipts/${got.receipt.id}/reverse`)
          .set(w.owner.auth)
          .send({ reason: 'عدد غلط' });
      await reverse().expect(201);
      expect(await stock(m.sizes['48'])).toBe(0);
      expect(await dressing(s.id)).toMatchObject({ qty: 3, waiting: 0 });
      await reverse().expect(400);
      // And they can be sent again.
      await send(s.id, m, { '48': 3 }).expect(200);
    });

    it('a jacket alone is a whole item when its base has one part', async () => {
      const m = await w.model(['JACKET']);
      const s = await w.series([{ model: m, qty: { '48': 2 } }]);
      await w.start(s.id, m).expect(200);
      await w.move(s.id, m, 'JACKET', 1, 7, { '48': 2 }, { note: 'تجربة' }).expect(200);
      const id = (await send(s.id, m, { '48': 2 }).expect(200)).body.handover.id;
      await receive(id, m, { '48': 2 }).expect(200);
      expect(await stock(m.sizes['48'])).toBe(2);
    });

    it('only a working finished goods store of the same factory is accepted', async () => {
      const { s, m } = await dressed({ '48': 1 });
      const far = await w.store(w.f.F2);
      const fabric = await prisma.warehouse.findFirstOrThrow({
        where: { factoryId: w.f.F1, kind: { not: 'FINISHED' } },
      });
      for (const warehouseId of [far.id, fabric.id, randomUUID()])
        expect((await send(s.id, m, { '48': 1 }, { warehouseId }).expect(400)).body.code).toBe(
          'STORE_NOT_FOUND',
        );
    });
  });

  describe('PS-20', () => {
    const close = (id: string) =>
      http(app).post(`/series/${id}/close`).set(w.manager.auth).send({});

    it('a series closes only when no piece is in a stage and nothing waits for the store', async () => {
      const m = await w.model();
      const s = await w.series([{ model: m, qty: { '48': 2 } }]);
      await w.start(s.id, m).expect(200);
      await w.move(s.id, m, 'JACKET', 1, 6, { '48': 2 }, { note: 'تجربة' }).expect(200);
      let refused = (await close(s.id).expect(400)).body;
      expect(refused.code).toBe('PIECES_IN_PRODUCTION');
      expect(refused.message).toContain('2 جاكت في المكواة');
      expect(refused.message).toContain('2 بنطلون في القص');
      await w.move(s.id, m, 'JACKET', 6, 7, { '48': 2 }).expect(200);
      await w.move(s.id, m, 'TROUSERS', 1, 7, { '48': 2 }, { note: 'تجربة' }).expect(200);
      const id = (await send(s.id, m, { '48': 2 }).expect(200)).body.handover.id;
      refused = (await close(s.id).expect(400)).body;
      expect(refused.message).toContain('2 بدلة مستنيين استلام المخزن');
      const receipt = (await receive(id, m, { '48': 2 }).expect(200)).body.receipt;
      await close(s.id).expect(200);
      // Its pieces cannot come back into a series that is closed.
      const res = await http(app)
        .post(`/finished/receipts/${receipt.id}/reverse`)
        .set(w.owner.auth)
        .send({ reason: 'عدد غلط' })
        .expect(400);
      expect(res.body.code).toBe('SERIES_CLOSED');
      expect(await stock(m.sizes['48'])).toBe(2);
    });

    it('the checks that were there before still refuse', async () => {
      const m = await w.model();
      const s = await w.series([{ model: m, qty: { '48': 2 } }]);
      expect((await close(s.id).expect(400)).body.code).toBe('UNEXPLAINED_DIFFERENCE');
    });
  });

  it('PS-26: another factory, a missing permission and prices', async () => {
    const { s, m } = await dressed({ '48': 2 });
    await send(s.id, m, { '48': 1 }, {}, w.other).expect(403);
    await send(s.id, m, { '48': 1 }, {}, keeper).expect(403);
    const id = (await send(s.id, m, { '48': 1 }).expect(200)).body.handover.id;
    await w.get(`/handovers/${id}`, farKeeper).expect(403);
    await w.get(`/handovers/${id}`, w.other).expect(403);
    await receive(id, m, { '48': 1 }, {}, farKeeper).expect(403);
    await receive(id, m, { '48': 1 }, {}, w.boss).expect(403);
    await w.post(`/handovers/${id}/cancel`, {}, w.other).expect(403);
    const far = (await w.get('/handovers', farKeeper).expect(200)).body as { id: string }[];
    expect(far.map((h) => h.id)).not.toContain(id);
    const acct = await login(app, (await makeUser(prisma, { role: 'accountant' })).username);
    await w.get('/handovers', acct).expect(403);
    await w.get(`/handovers/${id}`, acct).expect(403);
    const got = await receive(id, m, { '48': 1 }).expect(200);
    const board = await w.get('/board').expect(200);
    for (const body of [got.body, board.body])
      expect(JSON.stringify(body)).not.toMatch(/price|cost|wage/i);
    const logged = await prisma.auditLog.findMany({ where: { entityId: id } });
    expect(logged.map((a) => a.action)).toEqual(['production.to_store', 'production.to_store']);
  });
});
