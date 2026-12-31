import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient, type ProductionPart } from '@prisma/client';
import { ProductionIntegrityService } from '../src/modules/production/production-integrity.service';
import { auditCount, createApp, http } from './helpers';
import { at, productionWorld, type ProductionWorld, type TestCard } from './production-helpers';

/** PS-04 to PS-11, PS-21, and PS-26 for their routes. */
describe('production board and moves (e2e)', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let w: ProductionWorld;
  let integrity: ProductionIntegrityService;

  beforeAll(async () => {
    app = await createApp();
    integrity = app.get(ProductionIntegrityService);
    w = await productionWorld(app, prisma);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  /** Rule: the balances are the sum of the ledger after everything every test did. */
  afterEach(async () => {
    expect(await integrity.check()).toEqual({ ok: true, differences: [] });
  });

  const QTY = { '48': 10, '50': 16 };
  /** A started series of one model. */
  const started = async (qty: Record<string, number> = QTY, parts?: ProductionPart[]) => {
    const m = await w.model(parts);
    const s = await w.series([{ model: m, qty }]);
    await w.start(s.id, m).expect(200);
    return { m, s };
  };
  const sizesOf = (c: TestCard | undefined, part: ProductionPart) =>
    Object.fromEntries((c?.sizes ?? []).map((x) => [x.size, x[part]]));
  const card = async (seriesId: string, itemId: string, who = w.boss) =>
    (await w.get(`/cards/${seriesId}/${itemId}`, who).expect(200)).body;
  const undo = (id: string, who = w.boss, reason = 'غلطة') =>
    w.post(`/moves/${id}/undo`, { reason }, who);
  const lastMove = async (seriesId: string) =>
    prisma.productionMove.findFirstOrThrow({ where: { seriesId }, orderBy: { seq: 'desc' } });
  const waste = (
    seriesId: string,
    m: { id: string; sizes: Record<string, string> },
    part: ProductionPart,
    no: number,
    qty: Record<string, number>,
    note: string | undefined = 'اتحرقت في المكبس',
  ) =>
    w.post('/waste', {
      seriesId,
      itemId: m.id,
      part,
      stageId: w.stage(no),
      note,
      clientRequestId: randomUUID(),
      lines: Object.entries(qty).map(([size, n]) => ({ itemId: m.sizes[size], qty: n })),
    });

  describe('PS-04 start cutting', () => {
    it('shows a planned model as not started, and one press starts both parts with the plan', async () => {
      const m = await w.model();
      const s = await w.series([{ model: m, qty: QTY }]);
      const before = await w.cardsOf(s.id);
      expect(before.map((c) => [c.parts, c.started, c.qty, c.lateDays])).toEqual([
        [['JACKET'], false, 26, 0],
        [['TROUSERS'], false, 26, 0],
      ]);
      const { body } = await w.start(s.id, m).expect(200);
      expect(body.cards.map((c: TestCard) => [c.parts, c.started, c.qty, c.days])).toEqual([
        [['JACKET'], true, 26, 0],
        [['TROUSERS'], true, 26, 0],
      ]);
      expect(body.cards[0].supervisor.id).toBe(w.boss.id);
      const moves = await prisma.productionMove.findMany({ where: { seriesId: s.id } });
      expect(moves.map((x) => x.kind)).toEqual(['START', 'START']);
      expect(moves.every((x) => x.createdById === w.boss.id)).toBe(true);
      expect((await w.start(s.id, m).expect(409)).body.code).toBe('ALREADY_STARTED');
    });

    it('a model received the old way stays off the board and cannot be started; the other one can', async () => {
      const [old, fresh] = [await w.model(), await w.model(['JACKET'])];
      const s = await w.series([
        { model: old, qty: { '48': 3 } },
        { model: fresh, qty: { '48': 4 } },
      ]);
      const store = await w.store();
      await http(app)
        .post('/finished/receipts')
        .set(w.manager.auth)
        .send({
          seriesId: s.id,
          warehouseId: store.id,
          factoryId: w.f.F1,
          lines: [{ itemId: old.sizes['48'], qty: '3' }],
        })
        .expect(201);
      expect((await w.cardsOf(s.id)).map((c) => [c.itemId, c.parts])).toEqual([
        [fresh.id, ['JACKET']],
      ]);
      expect((await w.start(s.id, old).expect(400)).body.code).toBe('NOT_TO_START');
      await w.start(s.id, fresh).expect(200);
    });

    it('takes the actual cut count while pieces are in cutting, above the plan too', async () => {
      const { m, s } = await started();
      const count = (part: ProductionPart, qty: Record<string, number>) =>
        w.post('/cut-count', {
          seriesId: s.id,
          itemId: m.id,
          part,
          clientRequestId: randomUUID(),
          lines: Object.entries(qty).map(([size, n]) => ({ itemId: m.sizes[size], qty: n })),
        });
      await count('JACKET', { '48': 12, '50': 15, '52': 1 }).expect(200);
      expect(sizesOf(await w.cardAt(s.id, 1, 'JACKET'), 'JACKET')).toEqual({
        '48': 12,
        '50': 15,
        '52': 1,
      });
      const { sizes } = await card(s.id, m.id);
      expect(sizes[0]).toMatchObject({
        size: '48',
        planned: 10,
        cut: { JACKET: 12, TROUSERS: 10 },
      });

      // Some moved on: the count cannot go below what already left.
      await w.move(s.id, m, 'JACKET', 1, 2, { '48': 8 }).expect(200);
      expect((await count('JACKET', { '48': 7 }).expect(409)).body.code).toBe('QUANTITY_CHANGED');
      await count('JACKET', { '48': 9 }).expect(200);
      expect(sizesOf(await w.cardAt(s.id, 1, 'JACKET'), 'JACKET')['48']).toBe(1);
      expect((await count('JACKET', { '48': 8, '50': 0, '52': 0 }).expect(400)).body.code).toBe(
        'NOTHING_LEFT_IN_CUTTING',
      );

      await w.move(s.id, m, 'TROUSERS', 1, 2, QTY).expect(200);
      expect((await count('TROUSERS', { '48': 11 }).expect(409)).body.code).toBe('NOT_IN_CUTTING');
    });

    it('rule 7: a new plan never changes the pieces, and a started model keeps its sizes', async () => {
      const { m, s } = await started();
      const plan = (qty: Record<string, number>) =>
        http(app)
          .put(`/series/${s.id}/plan`)
          .set(w.manager.auth)
          .send({
            plan: Object.entries(qty).map(([size, plannedQty]) => ({
              itemId: m.sizes[size],
              plannedQty,
            })),
          });
      for (const less of [{ '48': 10 }, { '48': 10, '50': 0 }] as Record<string, number>[])
        expect((await plan(less).expect(400)).body.code).toBe('MODEL_IN_PRODUCTION');
      await plan({ '48': 5, '50': 40, '52': 3 }).expect(200);
      expect((await w.cardAt(s.id, 1, 'JACKET'))!.qty).toBe(26);
    });
  });

  describe('PS-05 the board', () => {
    it('has the seven stages, separate cards for two models, and the oldest first', async () => {
      const [a, b] = [await w.model(), await w.model(['JACKET'])];
      const s = await w.series([
        { model: a, qty: { '48': 2 } },
        { model: b, qty: { '48': 5 } },
      ]);
      await at('2019-01-06T10:00:00+02:00', () => w.start(s.id, b).expect(200));
      await at('2019-01-05T10:00:00+02:00', () => w.start(s.id, a).expect(200));
      const { body } = await w.get('/board').expect(200);
      expect(body.stages.map((x: { no: number }) => x.no)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(
        body.cards.filter((c: TestCard) => c.seriesId === s.id).map((c: TestCard) => c.itemId),
      ).toEqual([a.id, a.id, b.id]);
      expect(body.cards.find((c: TestCard) => c.seriesId === s.id)).toMatchObject({
        seriesNo: s.displayNo,
        colorHex: '#1f2a44',
        factoryId: w.f.F1,
      });
    });

    it('rule 6: jacket and trousers become one card of suits at dressing, matched by size', async () => {
      const { m, s } = await started({ '48': 10, '50': 12 });
      const skip = { note: 'تجربة' };
      await w.move(s.id, m, 'TROUSERS', 1, 7, { '48': 10, '50': 12 }, skip).expect(200);
      await w.move(s.id, m, 'JACKET', 1, 7, { '48': 10 }, skip).expect(200);
      const c = await w.cardAt(s.id, 7);
      expect(c).toMatchObject({ parts: ['JACKET', 'TROUSERS'], qty: 10, missing: { JACKET: 12 } });
      expect((await w.cardsOf(s.id)).length).toBe(2);

      const coat = await started({ '48': 4 }, ['JACKET']);
      await w.move(coat.s.id, coat.m, 'JACKET', 1, 7, { '48': 4 }, skip).expect(200);
      expect(await w.cardAt(coat.s.id, 7)).toMatchObject({
        parts: ['JACKET'],
        qty: 4,
        missing: {},
      });
    });
  });

  describe('PS-07, PS-08 hand over', () => {
    it('moves the pieces, tells the receiver, and leaves the rest where it was', async () => {
      const { m, s } = await started();
      await w.move(s.id, m, 'JACKET', 1, 2, { '48': 10, '50': 4 }).expect(200);
      expect(sizesOf(await w.cardAt(s.id, 1, 'JACKET'), 'JACKET')).toEqual({ '50': 12 });
      const there = await w.cardAt(s.id, 2);
      expect(there).toMatchObject({ qty: 14, supervisor: { id: w.next.id } });
      const bell = await prisma.notification.findFirstOrThrow({
        where: { userId: w.next.id, type: 'production.handed_over' },
        orderBy: { createdAt: 'desc' },
      });
      expect(bell.payload).toMatchObject({
        documentId: `${s.id}_${m.id}`,
        titleAr: `استلمت 14 جاكت من السري ${s.displayNo} في الترقيم`,
      });
      // A later part joins the first in one card.
      await w.move(s.id, m, 'JACKET', 1, 2, { '50': 12 }).expect(200);
      expect((await w.cardAt(s.id, 2))!.qty).toBe(26);
      expect(await w.cardAt(s.id, 1, 'JACKET')).toBeUndefined();
    });

    it('refuses more than there is, a size of another model, and someone who is not the supervisor', async () => {
      const { m, s } = await started();
      const over = await w.move(s.id, m, 'JACKET', 1, 2, { '48': 11 }).expect(409);
      expect(over.body).toMatchObject({ code: 'QUANTITY_CHANGED', details: { size: '48' } });
      const foreign = await w.model();
      const line = { lines: [{ itemId: foreign.sizes['48'], qty: 1 }] };
      expect((await w.move(s.id, m, 'JACKET', 1, 2, {}, line).expect(400)).body.code).toBe(
        'SIZE_NOT_IN_MODEL',
      );
      const outsider = { supervisorId: w.other.id };
      expect(
        (await w.move(s.id, m, 'JACKET', 1, 2, { '48': 1 }, outsider).expect(400)).body.code,
      ).toBe('NOT_STAGE_SUPERVISOR');
      for (const qty of [0, -1, 1.5])
        await w.move(s.id, m, 'JACKET', 1, 2, { '48': qty }).expect(400);
      expect((await w.cardAt(s.id, 1, 'JACKET'))!.qty).toBe(26);
    });

    it('rule 2: of two hand-overs of the same pieces at once, one succeeds', async () => {
      const { m, s } = await started();
      const results = await Promise.all(
        [1, 2, 3].map(() => w.move(s.id, m, 'JACKET', 1, 2, { '48': 10, '50': 16 })),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      for (const r of results.filter((x) => x.status === 409))
        expect(r.body.code).toBe('QUANTITY_CHANGED');
      expect((await w.cardAt(s.id, 2))!.qty).toBe(26);
    });

    it('rule 3: the same press twice, also at once, is one move', async () => {
      const { m, s } = await started();
      const once = { clientRequestId: randomUUID() };
      const results = await Promise.all(
        [1, 2].map(() => w.move(s.id, m, 'JACKET', 1, 2, { '48': 3 }, once)),
      );
      results.push(await w.move(s.id, m, 'JACKET', 1, 2, { '48': 3 }, once));
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      expect((await w.cardAt(s.id, 2))!.qty).toBe(3);
      const other = await started();
      expect(
        (await w.move(other.s.id, other.m, 'JACKET', 1, 2, { '48': 3 }, once).expect(409)).body
          .code,
      ).toBe('REQUEST_REUSED');
    });

    it('rule 4: a closed series accepts no move and leaves the board', async () => {
      const { m, s } = await started();
      await prisma.series.update({ where: { id: s.id }, data: { isClosed: true } });
      expect((await w.move(s.id, m, 'JACKET', 1, 2, { '48': 1 }).expect(400)).body.code).toBe(
        'SERIES_CLOSED',
      );
      expect((await undo((await lastMove(s.id)).id).expect(400)).body.code).toBe('SERIES_CLOSED');
      expect(await w.cardsOf(s.id)).toEqual([]);
    });
  });

  describe('rules 8 to 10: age and late', () => {
    // 2019-01-05 is a Saturday, 2019-01-11 a Friday. Cutting is late after 3 days, numbering after 2.
    it('a partial hand-over keeps the age, Fridays and Sundays do not count, and late starts after the limit', async () => {
      const m = await w.model(['JACKET']);
      const s = await w.series([{ model: m, qty: { '48': 10 } }]);
      await at('2019-01-08T09:00:00+02:00', () => w.start(s.id, m).expect(200));
      const seen = (moment: string, no = 1) =>
        at(moment, async () => {
          const c = await w.cardAt(s.id, no);
          return c && [c.qty, c.days, c.lateDays];
        });
      expect(await seen('2019-01-10T23:00:00+02:00')).toEqual([10, 2, 0]);
      await at('2019-01-10T12:00:00+02:00', () =>
        w.move(s.id, m, 'JACKET', 1, 2, { '48': 4 }).expect(200),
      );
      expect(await seen('2019-01-11T12:00:00+02:00')).toEqual([6, 2, 0]); // Friday
      expect(await seen('2019-01-12T12:00:00+02:00')).toEqual([6, 3, 0]); // at the limit
      expect(await seen('2019-01-13T12:00:00+02:00')).toEqual([6, 3, 0]); // Sunday
      expect(await seen('2019-01-14T00:05:00+02:00')).toEqual([6, 4, 1]); // the day after it

      // First in, first out: once the four old pieces left numbering, the age is that of the new ones.
      await at('2019-01-14T09:00:00+02:00', () =>
        w.move(s.id, m, 'JACKET', 1, 2, { '48': 6 }).expect(200),
      );
      expect(await seen('2019-01-14T10:00:00+02:00', 2)).toEqual([10, 2, 0]);
      await at('2019-01-14T11:00:00+02:00', () =>
        w.move(s.id, m, 'JACKET', 2, 3, { '48': 4 }).expect(200),
      );
      expect(await seen('2019-01-14T12:00:00+02:00', 2)).toEqual([6, 0, 0]);

      // Sent back: a new age where they return. Undone: as if it never happened.
      await at('2019-01-15T09:00:00+02:00', () =>
        w
          .move(
            s.id,
            m,
            'JACKET',
            3,
            1,
            { '48': 4 },
            { note: 'عيب في القص', supervisorId: w.boss.id },
          )
          .expect(200),
      );
      expect(await seen('2019-01-16T09:00:00+02:00')).toEqual([4, 1, 0]);
      await undo((await lastMove(s.id)).id, w.manager).expect(200);
      expect(await seen('2019-01-16T09:00:00+02:00', 3)).toEqual([4, 2, 0]);
    });
  });

  describe('PS-09 send back or skip', () => {
    it('needs a note in both cases, and both show in the history', async () => {
      const { m, s } = await started();
      const go = (from: number, to: number, note?: string) =>
        w.move(s.id, m, 'JACKET', from, to, { '48': 10 }, { note });
      expect((await go(1, 3).expect(400)).body.code).toBe('NOTE_REQUIRED');
      expect((await go(1, 3, '  ').expect(400)).body.code).toBe('NOTE_REQUIRED');
      await go(1, 3, 'مش محتاج ترقيم').expect(200);
      expect((await go(3, 2).expect(400)).body.code).toBe('NOTE_REQUIRED');
      await go(3, 2, 'رجع يترقّم').expect(200);
      expect((await go(2, 2, 'x').expect(400)).body.code).toBe('SAME_STAGE');

      const body = await card(s.id, m.id);
      const jacket = (no: number) => body.lines[no - 1].lines[0];
      expect(
        body.moves.slice(2).map((x: { kind: string; note: string }) => [x.kind, x.note]),
      ).toEqual([
        ['FORWARD', 'مش محتاج ترقيم'],
        ['BACK', 'رجع يترقّم'],
      ]);
      expect(jacket(2)).toMatchObject({ count: 10, returned: true, partial: false });
      expect(jacket(3)).toMatchObject({ count: 0, here: 0 });
      expect(jacket(1)).toMatchObject({ count: 26, here: 16, partial: true, returned: false });
      expect(jacket(1).notes).toEqual(['مش محتاج ترقيم']);
      expect(
        await prisma.notification.count({
          where: { userId: w.next.id, type: 'production.returned' },
        }),
      ).toBeGreaterThan(0);
    });
  });

  it('text with a null character is a 400 in a body, a list and a query, not a server error', async () => {
    const { m, s } = await started();
    const bad = await w.move(s.id, m, 'JACKET', 1, 2, { '48': 1 }, { note: 'أ\0' }).expect(400);
    expect(bad.body.code).toBe('INVALID_CHARACTER');
    await w.post('/start', { seriesId: s.id, itemId: m.id, lines: [{ x: '\0' }] }).expect(400);
    const q = await http(app).get('/reports/craftsmen-output?q=%00').set(w.owner.auth);
    expect([q.status, q.body.code]).toEqual([400, 'INVALID_CHARACTER']);
  });

  describe('PS-10 waste', () => {
    it('takes pieces out with a reason, tells the owner, and suggests a variance on the series', async () => {
      const { m, s } = await started();
      const noReason = {
        seriesId: s.id,
        itemId: m.id,
        part: 'JACKET',
        stageId: w.stage(1),
        clientRequestId: randomUUID(),
        lines: [{ itemId: m.sizes['48'], qty: 1 }],
      };
      await w.post('/waste', noReason).expect(400);
      await waste(s.id, m, 'JACKET', 1, { '48': 2 }).expect(200);
      await waste(s.id, m, 'TROUSERS', 1, { '48': 1 }).expect(200);
      expect((await waste(s.id, m, 'JACKET', 1, { '48': 9 }).expect(409)).body.code).toBe(
        'QUANTITY_CHANGED',
      );
      expect(sizesOf(await w.cardAt(s.id, 1, 'JACKET'), 'JACKET')['48']).toBe(8);
      const told = await prisma.notification.findMany({
        where: {
          type: 'production.waste',
          payload: { path: ['documentId'], equals: `${s.id}_${m.id}` },
        },
        include: { user: true },
      });
      expect(told.map((n) => n.userId)).toContain(w.owner.id);
      expect(told.some((n) => n.user.isSuperAdmin)).toBe(false);

      // Two jackets and one pair of trousers are ruined: two suits can no longer be completed.
      const rec = async () =>
        (
          await http(app).get(`/series/${s.id}`).set(w.manager.auth).expect(200)
        ).body.reconciliation.find((r: { itemId: string }) => r.itemId === m.sizes['48']);
      expect(await rec()).toMatchObject({ unexplained: 10, suggestedWaste: 2 });
      await http(app)
        .post(`/series/${s.id}/variances`)
        .set(w.manager.auth)
        .send({ itemId: m.sizes['48'], reason: 'PRODUCTION_WASTE', qty: 2 })
        .expect(200);
      expect(await rec()).toMatchObject({ unexplained: 8, suggestedWaste: 0 });
    });
  });

  describe('PS-11 undo', () => {
    it('undoes only the last move of the pieces, once, with a reason', async () => {
      const { m, s } = await started();
      await w.move(s.id, m, 'JACKET', 1, 2, { '48': 10 }).expect(200);
      const first = await lastMove(s.id);
      await w.move(s.id, m, 'JACKET', 2, 3, { '48': 4 }).expect(200);
      const second = await lastMove(s.id);
      expect((await undo(first.id).expect(409)).body.code).toBe('MOVED_ON');
      await undo(second.id, w.boss, '').expect(400);
      await undo(second.id).expect(200);
      expect((await undo(second.id).expect(409)).body.code).toBe('ALREADY_UNDONE');
      expect((await undo((await lastMove(s.id)).id).expect(400)).body.code).toBe(
        'CANNOT_UNDO_UNDO',
      );
      await undo(first.id).expect(200);
      expect((await w.cardAt(s.id, 1, 'JACKET'))!.qty).toBe(26);
      const { moves } = await card(s.id, m.id);
      expect(moves.filter((x: { undone: boolean }) => x.undone)).toHaveLength(2);
    });

    it('undoes waste and a cut count, and a start takes back both parts', async () => {
      const { m, s } = await started();
      await waste(s.id, m, 'JACKET', 1, { '48': 2 }).expect(200);
      const start = await prisma.productionMove.findFirstOrThrow({
        where: { seriesId: s.id, part: 'TROUSERS' },
      });
      expect((await undo(start.id).expect(409)).body.code).toBe('MOVED_ON');
      await undo((await lastMove(s.id)).id).expect(200);
      await w
        .post('/cut-count', {
          seriesId: s.id,
          itemId: m.id,
          part: 'JACKET',
          clientRequestId: randomUUID(),
          lines: [
            { itemId: m.sizes['48'], qty: 7 },
            { itemId: m.sizes['50'], qty: 20 },
          ],
        })
        .expect(200);
      await undo((await lastMove(s.id)).id).expect(200);
      expect(sizesOf(await w.cardAt(s.id, 1, 'JACKET'), 'JACKET')).toEqual(QTY);
      await undo(start.id).expect(200);
      const cards = await w.cardsOf(s.id);
      expect(cards.map((c) => [c.started, c.qty])).toEqual([
        [false, 26],
        [false, 26],
      ]);
      await w.start(s.id, m).expect(200);
    });

    it('one undoes their own move on the same Cairo day; later or for others it needs the permission', async () => {
      const { m, s } = await started();
      await at('2019-02-04T23:50:00+02:00', () =>
        w.move(s.id, m, 'JACKET', 1, 2, { '48': 1 }).expect(200),
      );
      const { id } = await lastMove(s.id);
      const can = (who = w.boss) =>
        card(s.id, m.id, who).then(
          (b) => b.moves.find((x: { id: string }) => x.id === id).canUndo as boolean,
        );
      await at('2019-02-04T23:55:00+02:00', async () => {
        expect(await can()).toBe(true);
        expect(await can(w.next)).toBe(false);
        await undo(id, w.next).expect(403);
      });
      await at('2019-02-05T00:05:00+02:00', async () => {
        expect(await can()).toBe(false);
        await undo(id).expect(403);
        expect(await can(w.manager)).toBe(true);
        await undo(id, w.manager).expect(200);
      });
    });
  });

  describe('PS-21 production card', () => {
    it('has a jacket and a trousers line for each stage, the plan and what was cut', async () => {
      const { m, s } = await started();
      await w
        .move(s.id, m, 'TROUSERS', 1, 2, { '48': 10, '50': 6 }, { note: 'القماش ناقص متر' })
        .expect(200);
      const body = await card(s.id, m.id);
      expect(body).toMatchObject({ seriesNo: s.displayNo, started: true, isClosed: false });
      expect(body.lines).toHaveLength(7);
      expect(body.lines[0].lines).toMatchObject([
        { part: 'JACKET', count: 26, here: 26, deliveredAt: null, partial: false },
        { part: 'TROUSERS', count: 26, here: 10, partial: true, notes: ['القماش ناقص متر'] },
      ]);
      expect(body.lines[1].lines[1]).toMatchObject({
        count: 16,
        here: 16,
        supervisor: { id: w.next.id },
      });
      expect(body.lines[2].lines[1]).toMatchObject({ count: 0, receivedAt: null });
      // A model that is planned but not started has a card too; one that is not in the series does not.
      const fresh = await w.series([{ model: m, qty: QTY }]);
      expect(await card(fresh.id, m.id)).toMatchObject({ started: false, moves: [] });
      const stranger = await w.model();
      await w.get(`/cards/${fresh.id}/${stranger.id}`).expect(404);
    });
  });

  describe('PS-26 access', () => {
    it('another factory is neither shown nor changed, and a missing permission is refused', async () => {
      const { m, s } = await started();
      const { id } = await lastMove(s.id);
      const ref = { seriesId: s.id, itemId: m.id, clientRequestId: randomUUID() };
      const lines = [{ itemId: m.sizes['48'], qty: 1 }];
      const writes: [string, object][] = [
        ['/start', ref],
        [
          '/hand-over',
          {
            ...ref,
            part: 'JACKET',
            fromStageId: w.stage(1),
            toStageId: w.stage(2),
            supervisorId: w.next.id,
            lines,
          },
        ],
        ['/cut-count', { ...ref, part: 'JACKET', lines }],
        ['/waste', { ...ref, part: 'JACKET', stageId: w.stage(1), note: 'سبب', lines }],
        [`/moves/${id}/undo`, { reason: 'سبب' }],
      ];
      const keeper = await w.person('storekeeper', 'F1');
      for (const who of [w.other, keeper]) {
        for (const [path, body] of writes) await w.post(path, body, who).expect(403);
        await w.get(`/cards/${s.id}/${m.id}`, who).expect(403);
        await w.get(`/board?factoryId=${w.f.F1}`, who).expect(403);
      }
      await w.get('/board', keeper).expect(403);
      expect(await w.cardsOf(s.id, w.other)).toEqual([]);
      const { body } = await w.get('/board', w.other).expect(200);
      expect(body.supervisors.every((x: { factoryId: string }) => x.factoryId === w.f.F2)).toBe(
        true,
      );
      expect((await w.cardsOf(s.id)).length).toBe(2);
    });

    it('writes every move to the audit log, and no answer carries a price', async () => {
      const { m, s } = await started();
      const where = { entityType: 'ProductionMove', factoryId: w.f.F1 };
      const before = await auditCount(prisma, where);
      const moved = await w.move(s.id, m, 'JACKET', 1, 2, { '48': 1 }).expect(200);
      await undo((await lastMove(s.id)).id).expect(200);
      expect(await auditCount(prisma, where)).toBe(before + 2);
      const answers = [moved.body, (await w.get('/board')).body, await card(s.id, m.id)];
      expect(JSON.stringify(answers)).not.toMatch(/"[^"]*(price|cost|wage|value|amount)[^"]*":/i);
    });
  });

  describe('the ledger', () => {
    it('cannot be changed or deleted in the database', async () => {
      await started();
      for (const table of ['production_moves', 'production_move_lines']) {
        const column = table === 'production_moves' ? 'note' : 'qty';
        for (const sql of [
          `UPDATE ${table} SET ${column} = ${column}`,
          `DELETE FROM ${table}`,
          `TRUNCATE ${table} CASCADE`,
        ])
          await expect(prisma.$executeRawUnsafe(sql)).rejects.toThrow();
      }
    });

    it('equals the balances after a random mix of moves, returns, waste and undos', async () => {
      // A fixed sequence, so that a failure can be repeated.
      let seed = 20301;
      const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
      const { m, s } = await started({ '48': 20, '50': 20, '52': 20 });
      const done = { moved: 0, undone: 0, refused: 0 };
      for (let i = 0; i < 120; i++) {
        const full = await prisma.productionBalance.findMany({
          where: { seriesId: s.id, qty: { gt: 0 } },
          include: { stage: true, item: true },
          orderBy: [{ stage: { no: 'asc' } }, { part: 'asc' }, { item: { size: 'asc' } }],
        });
        const pick = full[rnd(full.length)];
        const part = pick.part;
        const from = pick.stage.no;
        const to = 1 + rnd(7);
        const qty = { [pick.item.size!]: 1 + rnd(12) };
        const roll = rnd(10);
        const res =
          roll < 2
            ? await undo((await lastMove(s.id)).id)
            : roll < 3
              ? await waste(s.id, m, part, from, { [pick.item.size!]: 1 })
              : await w.move(s.id, m, part, from, to, qty, { note: 'خلط' });
        expect([200, 400, 409]).toContain(res.status);
        if (res.status !== 200) done.refused++;
        else if (roll < 2) done.undone++;
        else done.moved++;
      }
      expect(done.moved).toBeGreaterThan(20);
      expect(done.undone).toBeGreaterThan(5);
      expect(done.refused).toBeGreaterThan(5);
      expect(await integrity.check()).toEqual({ ok: true, differences: [] });
      const negative = await prisma.productionBalance.count({ where: { qty: { lt: 0 } } });
      expect(negative).toBe(0);
      // Nothing is lost: what was cut is in a stage or was ruined.
      const { body } = await w.get(`/cards/${s.id}/${m.id}`).expect(200);
      const jacket = body.lines[0].lines[0].count;
      expect(jacket).toBe(60);
    }, 60_000);
  });
});
