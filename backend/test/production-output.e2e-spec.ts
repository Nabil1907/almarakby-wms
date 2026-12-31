import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient, type ProductionPart, type WorkstationKind } from '@prisma/client';
import { auditCount, createApp, http } from './helpers';
import { at, productionWorld, type ProductionWorld, type TestModel } from './production-helpers';

interface Machine {
  id: string;
  code: string;
  stepId: string;
}
interface Sheet {
  sizes: { itemId: string; size: string; reached: number; required: number }[];
  rows: {
    workstation: { id: string; worker: { id: string; name: string } | null };
    step: { id: string };
    stepNo: number | null;
    open: boolean;
    cells: Record<
      string,
      { qty: number; before: number; makers?: { id: string; name: string; qty: number }[] }
    >;
  }[];
  done: Record<string, Record<string, number>>;
}

/** 2019-01-05 is a Saturday. */
const SAT = '2019-01-05';
const NEXT_SAT = '2019-01-12';

/** PS-12 to PS-17, and PS-26 for their routes. */
describe('production output (e2e)', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let w: ProductionWorld;
  let steps: { id: string; stageId: string; part: ProductionPart; sortOrder: number }[];

  beforeAll(async () => {
    app = await createApp();
    w = await productionWorld(app, prisma);
    steps = await prisma.productionStep.findMany({ orderBy: { sortOrder: 'asc' } });
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  /** Nobody ever has a total below zero, on any machine, step, size or week. */
  afterEach(async () => {
    const bad = await prisma.$queryRaw`
      SELECT 1 FROM production_outputs
      GROUP BY workstation_id, worker_id, step_id, series_id, item_id, work_date HAVING sum(qty) < 0`;
    expect(bad).toEqual([]);
  });

  const stepsOf = (no: number, part: ProductionPart) =>
    steps.filter((s) => s.stageId === w.stage(no) && s.part === part);
  const machine = async (
    stepId: string,
    factoryId = w.f.F1,
    kind: WorkstationKind = 'MACHINE',
  ): Promise<Machine> =>
    prisma.workstation.create({
      data: { factoryId, kind, stepId, code: randomUUID().slice(0, 8).toUpperCase() },
    });
  const worker = async (factoryId = w.f.F1) =>
    prisma.worker.create({ data: { factoryId, name: `صنايعي ${randomUUID().slice(0, 8)}` } });
  const put = (id: string, workerId: string | null, who = w.boss) =>
    http(app).put(`/production/workstations/${id}/worker`).set(who.auth).send({ workerId });
  const staffed = async (stepId: string, kind?: WorkstationKind) => {
    const m = await machine(stepId, w.f.F1, kind);
    const p = await worker();
    await put(m.id, p.id).expect(200);
    return { m, p };
  };

  /** A started series with all its pieces of one part at a stage. */
  const madeTo = async (
    no: number,
    part: ProductionPart = 'JACKET',
    qty: Record<string, number> = { '48': 10, '50': 16 },
  ) => {
    const model = await w.model();
    const s = await w.series([{ model, qty }]);
    await w.start(s.id, model).expect(200);
    if (no > 1) await w.move(s.id, model, part, 1, no, qty, { note: 'للتجربة' }).expect(200);
    return { model, s };
  };
  const save = (
    x: { m: { id: string; stepId: string }; s: { id: string }; model: TestModel },
    qty: Record<string, number>,
    extra: object = {},
    who = w.boss,
  ) =>
    w.post(
      '/output',
      {
        clientRequestId: randomUUID(),
        workstationId: x.m.id,
        stepId: x.m.stepId,
        seriesId: x.s.id,
        itemId: x.model.id,
        week: new Date().toISOString().slice(0, 10),
        lines: Object.entries(qty).map(([size, n]) => ({ itemId: x.model.sizes[size], qty: n })),
        ...extra,
      },
      who,
    );
  const weekly = async (
    x: { s: { id: string }; model: TestModel },
    no: number,
    part: ProductionPart = 'JACKET',
    week = '',
    who = w.boss,
  ) =>
    (
      await w
        .get(
          `/output/weekly?factoryId=${w.f.F1}&stageId=${w.stage(no)}&part=${part}` +
            `&seriesId=${x.s.id}&itemId=${x.model.id}${week && `&week=${week}`}`,
          who,
        )
        .expect(200)
    ).body as {
      week: { from: string; to: string; isCurrent: boolean };
      models: { seriesId: string; itemId: string }[];
      sheet: Sheet;
    };
  const cell = (sheet: Sheet, m: { id: string }, model: TestModel, size: string) =>
    sheet.rows.find((r) => r.workstation.id === m.id)?.cells[model.sizes[size]];
  const shares = async (m: { id: string }, week = '') =>
    Object.fromEntries(
      (
        (await w.get(`/output/summary${week && `?week=${week}`}`).expect(200)).body.shares as {
          workstation: { id: string };
          worker: { id: string };
          qty: number;
        }[]
      )
        .filter((r) => r.workstation.id === m.id)
        .map((r) => [r.worker.id, r.qty]),
    );

  describe('PS-12 the craftsman on a machine', () => {
    it('changes at once, and one craftsman may be on several machines', async () => {
      const [step] = stepsOf(4, 'JACKET');
      const { m, p } = await staffed(step.id);
      const second = await machine(step.id);
      const { body } = await put(second.id, p.id).expect(200);
      expect(body.worker).toEqual({ id: p.id, name: p.name });
      const other = await worker();
      await put(m.id, other.id).expect(200);
      await put(m.id, other.id).expect(200);
      const rows = await prisma.workstationAssignment.findMany({
        where: { workstationId: m.id },
        orderBy: { fromAt: 'asc' },
      });
      expect(rows.map((r) => [r.workerId, r.toAt === null])).toEqual([
        [p.id, false],
        [other.id, true],
      ]);
      expect((await put(m.id, null).expect(200)).body.worker).toBeNull();
    });

    it('takes only an active craftsman of the same factory, on an active machine', async () => {
      const m = await machine(stepsOf(4, 'JACKET')[0].id);
      const away = await worker(w.f.F2);
      expect((await put(m.id, away.id).expect(400)).body.code).toBe('WORKER_NOT_FOUND');
      const gone = await worker();
      await prisma.worker.update({ where: { id: gone.id }, data: { isActive: false } });
      await put(m.id, gone.id).expect(400);
      await prisma.workstation.update({ where: { id: m.id }, data: { isActive: false } });
      const res = await put(m.id, (await worker()).id).expect(400);
      expect(res.body.code).toBe('WORKSTATION_STOPPED');
    });

    it('two people changing one machine at once leave one craftsman on it', async () => {
      const m = await machine(stepsOf(4, 'JACKET')[0].id);
      const people = await Promise.all([1, 2, 3].map(() => worker()));
      const all = await Promise.all(people.map((p) => put(m.id, p.id)));
      expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(
        await prisma.workstationAssignment.count({ where: { workstationId: m.id, toAt: null } }),
      ).toBe(1);
    });
  });

  describe('PS-13 the weekly sheet', () => {
    it('writes the total of the week and stores only the difference', async () => {
      const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[0].id)) };
      const first = await save(x, { '48': 6, '50': 4 }).expect(200);
      expect(cell(first.body, x.m, x.model, '48')).toEqual({ qty: 6, before: 0 });
      await save(x, { '48': 10 }).expect(200);
      await save(x, { '48': 10 }).expect(200);
      const rows = await prisma.productionOutput.findMany({
        where: { workstationId: x.m.id },
        orderBy: { seq: 'asc' },
      });
      expect(rows.map((r) => r.qty)).toEqual([6, 4, 4]);
      const { sheet, week, models } = await weekly(x, 4);
      expect(week.isCurrent).toBe(true);
      expect(models.map((m) => m.seriesId)).toContain(x.s.id);
      expect(sheet.sizes).toEqual([
        { itemId: x.model.sizes['48'], size: '48', reached: 10, required: 10 },
        { itemId: x.model.sizes['50'], size: '50', reached: 16, required: 16 },
      ]);
      expect(sheet.done[x.m.stepId]).toEqual({
        [x.model.sizes['48']]: 10,
        [x.model.sizes['50']]: 4,
      });
    });

    it('rule 11: refuses more than what reached the stage, over all machines and weeks', async () => {
      const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[1].id)) };
      const y = { ...x, ...(await staffed(x.m.stepId)) };
      await at(`${SAT}T10:00:00+02:00`, () => save(x, { '48': 3 }, { week: SAT }).expect(200));
      await save(y, { '48': 5 }).expect(200);
      const res = await save(x, { '48': 3, '50': 1 }).expect(400);
      expect(res.body).toMatchObject({
        code: 'OUTPUT_ABOVE_REACHED',
        details: { size: '48', max: 2 },
      });
      // Nothing of a refused save is kept.
      expect((await weekly(x, 4)).sheet.done[x.m.stepId][x.model.sizes['50']]).toBeUndefined();
      const { body } = await save(x, { '48': 2 }).expect(200);
      expect(cell(body, x.m, x.model, '48')).toEqual({ qty: 2, before: 3 });
    });

    it('rule 11: pieces that went on or were ruined still count, pieces sent back do not', async () => {
      const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[0].id)) };
      await w.move(x.s.id, x.model, 'JACKET', 4, 5, { '48': 4 }).expect(200);
      await w
        .post('/waste', {
          seriesId: x.s.id,
          itemId: x.model.id,
          part: 'JACKET',
          stageId: w.stage(4),
          note: 'اتقطعت',
          clientRequestId: randomUUID(),
          lines: [{ itemId: x.model.sizes['48'], qty: 1 }],
        })
        .expect(200);
      const { body } = await save(x, { '48': 10 }).expect(200);
      expect(body.sizes[0]).toMatchObject({ reached: 10, required: 9 });
      // Sent back: what was recorded stays, and only more is refused.
      await w
        .move(x.s.id, x.model, 'JACKET', 4, 3, { '48': 3, '50': 10 }, { note: 'مكبس تاني' })
        .expect(200);
      const back = (await weekly(x, 4)).sheet;
      expect(cell(back, x.m, x.model, '48')).toEqual({ qty: 10, before: 0 });
      expect(back.sizes.map((s) => s.reached)).toEqual([7, 6]);
      await save(x, { '48': 11 }).expect(400);
      await save(x, { '48': 9 }).expect(200);
      expect((await save(x, { '48': 10 }).expect(400)).body.details.max).toBe(9);
    });

    it('rule 15: refuses output on a machine without a craftsman', async () => {
      const made = await madeTo(4);
      const m = await machine(stepsOf(4, 'JACKET')[0].id);
      const res = await save({ ...made, m }, { '48': 1 }).expect(400);
      expect(res.body.code).toBe('NO_WORKER_ON_MACHINE');
    });

    it('the same press twice is one entry, and two people cannot pass the limit together', async () => {
      const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[0].id)) };
      const y = { ...x, ...(await staffed(x.m.stepId)) };
      const clientRequestId = randomUUID();
      const twice = await Promise.all([1, 2].map(() => save(x, { '48': 6 }, { clientRequestId })));
      expect(twice.map((r) => r.status)).toEqual([200, 200]);
      expect(await prisma.productionOutput.count({ where: { clientRequestId } })).toBe(1);
      expect((await save(y, { '48': 1 }, { clientRequestId }).expect(409)).body.code).toBe(
        'REQUEST_REUSED',
      );
      const race = await Promise.all([save(x, { '50': 10 }), save(y, { '50': 10 })]);
      expect(race.map((r) => r.status).sort()).toEqual([200, 400]);
    });

    it('rule 4: a closed series takes no output', async () => {
      const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[0].id)) };
      await prisma.series.update({ where: { id: x.s.id }, data: { isClosed: true } });
      expect((await save(x, { '48': 1 }).expect(400)).body.code).toBe('SERIES_CLOSED');
    });

    it('PS-02: a new step for the machine leaves the old output on the old step', async () => {
      const [a, b] = stepsOf(4, 'JACKET');
      const x = { ...(await madeTo(4)), ...(await staffed(a.id)) };
      await save(x, { '48': 6 }).expect(200);
      await prisma.workstation.update({ where: { id: x.m.id }, data: { stepId: b.id } });
      const { sheet } = await weekly(x, 4);
      const mine = sheet.rows.filter((r) => r.workstation.id === x.m.id);
      expect(mine.map((r) => [r.step.id, r.open, r.cells[x.model.sizes['48']]?.qty ?? 0])).toEqual([
        [a.id, false, 6],
        [b.id, true, 0],
      ]);
      // The old step can be lowered, not raised.
      expect((await save(x, { '48': 7 }).expect(409)).body.code).toBe('WORKSTATION_CHANGED');
      await save(x, { '48': 5 }).expect(200);
      await save({ ...x, m: { ...x.m, stepId: b.id } }, { '48': 2 }).expect(200);
    });
  });

  it('PS-14, rule 14: two craftsmen share a machine and the number is lowered', async () => {
    const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[2].id)) };
    await save(x, { '48': 3 }).expect(200);
    await save(x, { '48': 5 }).expect(200);
    const second = await worker();
    await put(x.m.id, second.id).expect(200);
    await save(x, { '48': 9 }).expect(200);
    expect(await shares(x.m)).toEqual({ [x.p.id]: 5, [second.id]: 4 });
    // It is their pay, so nobody guesses whose pieces go.
    const makers = [
      { id: x.p.id, name: x.p.name, qty: 5 },
      { id: second.id, name: second.name, qty: 4 },
    ];
    expect(cell((await weekly(x, 4)).sheet, x.m, x.model, '48')?.makers).toEqual(makers);
    const res = await save(x, { '48': 4 }).expect(409);
    expect(res.body).toMatchObject({
      code: 'CHOOSE_WORKER',
      details: { size: '48', less: 5, makers },
    });
    const lower = (qty: number, ...takeFrom: { workerId: string; qty: number }[]) =>
      save(x, {}, { lines: [{ itemId: x.model.sizes['48'], qty, takeFrom }] });
    await lower(4, { workerId: second.id, qty: 5 }).expect(409);
    await lower(4, { workerId: second.id, qty: 4 }).expect(409);
    await lower(4, { workerId: x.p.id, qty: -1 }, { workerId: second.id, qty: 4 }).expect(400);
    expect(await shares(x.m)).toEqual({ [x.p.id]: 5, [second.id]: 4 });
    // The first made the mistake, though the second is on the machine now and wrote last.
    await lower(7, { workerId: x.p.id, qty: 2 }).expect(200);
    expect(await shares(x.m)).toEqual({ [x.p.id]: 3, [second.id]: 4 });
    await save(x, { '48': 9 }).expect(200);
    await lower(4, { workerId: second.id, qty: 5 }).expect(200);
    expect(await shares(x.m)).toEqual({ [x.p.id]: 3, [second.id]: 1 });
    await lower(3, { workerId: second.id, qty: 1 }).expect(200);
    // One craftsman left: nothing to choose.
    await save(x, { '48': 2 }).expect(200);
    await save(x, { '48': 4 }).expect(200);
    expect(await shares(x.m)).toEqual({ [x.p.id]: 2, [second.id]: 2 });
    // Nothing stays, so nothing to choose either.
    await save(x, { '48': 0 }).expect(200);
    expect(await shares(x.m)).toEqual({});
    const left = await prisma.productionOutput.aggregate({
      where: { workstationId: x.m.id },
      _sum: { qty: true },
    });
    expect(left._sum.qty).toBe(0);
  });

  it('PS-15: the irons of a part share one limit', async () => {
    const made = await madeTo(6, 'TROUSERS');
    const [step] = stepsOf(6, 'TROUSERS');
    const irons = await Promise.all([1, 2, 3].map(() => staffed(step.id, 'IRON')));
    await save({ ...made, ...irons[0] }, { '50': 6 }).expect(200);
    await save({ ...made, ...irons[1] }, { '50': 7 }).expect(200);
    const res = await save({ ...made, ...irons[2] }, { '50': 4 }).expect(400);
    expect(res.body.details.max).toBe(3);
    await save({ ...made, ...irons[2] }, { '50': 3 }).expect(200);
  });

  it('PS-16: the week by machine and by craftsman', async () => {
    const made = await madeTo(4);
    const [a, b] = stepsOf(4, 'JACKET');
    const one = await staffed(a.id);
    const two = await machine(b.id);
    await put(two.id, one.p.id).expect(200);
    await save({ ...made, m: one.m }, { '48': 5 }).expect(200);
    await save({ ...made, m: two }, { '48': 2 }).expect(200);
    const { body } = await w.get(`/output/summary?factoryId=${w.f.F1}`).expect(200);
    const mine = body.shares.filter((r: { worker: { id: string } }) => r.worker.id === one.p.id);
    expect(
      mine.map((r: { workstation: { id: string }; step: { id: string }; qty: number }) => [
        r.workstation.id,
        r.step.id,
        r.qty,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [one.m.id, a.id, 5],
        [two.id, b.id, 2],
      ]),
    );
  });

  describe('PS-17 weeks', () => {
    /** Four pieces on Friday night by `p`, two on Saturday by `q`. */
    const twoWeeks = async () => {
      const x = { ...(await madeTo(4)), m: await machine(stepsOf(4, 'JACKET')[0].id) };
      const [p, q] = [await worker(), await worker()];
      await at('2019-01-11T23:50:00+02:00', async () => {
        await put(x.m.id, p.id).expect(200);
        await save(x, { '48': 4 }, { week: '2019-01-11' }).expect(200);
      });
      await at('2019-01-12T00:10:00+02:00', async () => {
        await put(x.m.id, q.id).expect(200);
        await save(x, { '48': 2 }, { week: NEXT_SAT }).expect(200);
      });
      return { x, p, q };
    };

    it('Friday belongs to the week that ends, and Saturday starts a new one at midnight', async () => {
      const { x, p, q } = await twoWeeks();
      expect(await shares(x.m, SAT)).toEqual({ [p.id]: 4 });
      expect(await shares(x.m, NEXT_SAT)).toEqual({ [q.id]: 2 });
      const old = await weekly(x, 4, 'JACKET', '2019-01-09', w.owner);
      expect(old.week).toEqual({ from: SAT, to: '2019-01-11', isCurrent: false });
      expect(cell(old.sheet, x.m, x.model, '48')).toEqual({ qty: 4, before: 0 });
      const now = await weekly(x, 4, 'JACKET', NEXT_SAT, w.owner);
      expect(cell(now.sheet, x.m, x.model, '48')).toEqual({ qty: 2, before: 4 });
    });

    it('an ended week is read only without the right, and lists only what was made in it', async () => {
      const { x } = await twoWeeks();
      const other = await madeTo(4);
      const res = await save(x, { '48': 5 }, { week: SAT, reason: 'غلطة' }).expect(400);
      expect(res.body.code).toBe('WEEK_ENDED');
      const ids = async (who: typeof w.boss) =>
        (await weekly(x, 4, 'JACKET', SAT, who)).models.map((m) => m.seriesId);
      expect(await ids(w.boss)).toContain(x.s.id);
      expect(await ids(w.boss)).not.toContain(other.s.id);
      expect(await ids(w.owner)).toContain(other.s.id);
    });

    it('the owner corrects it with a reason; the old number stays, and counts for who was there', async () => {
      const { x, p, q } = await twoWeeks();
      expect((await save(x, { '48': 7 }, { week: SAT }, w.owner).expect(400)).body.code).toBe(
        'REASON_REQUIRED',
      );
      const where = { action: 'production.correct', factoryId: w.f.F1 };
      const before = await auditCount(prisma, where);
      const extra = { week: SAT, reason: 'العدد اتكتب غلط' };
      await save(x, { '48': 7 }, extra, w.owner).expect(200);
      expect(await shares(x.m, SAT)).toEqual({ [p.id]: 7 });
      await save(x, { '48': 1 }, extra, w.owner).expect(200);
      expect(await shares(x.m, SAT)).toEqual({ [p.id]: 1 });
      expect(await shares(x.m, NEXT_SAT)).toEqual({ [q.id]: 2 });
      expect(await auditCount(prisma, where)).toBe(before + 2);
      const rows = await prisma.productionOutput.findMany({
        where: { workstationId: x.m.id, note: { not: null } },
      });
      expect(rows.every((r) => r.workDate <= new Date('2019-01-11'))).toBe(true);
      expect((await save(x, { '48': 9 }, extra, w.owner).expect(400)).body.details.max).toBe(8);
    });

    it('a week that has not started is refused', async () => {
      const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[0].id)) };
      const later = new Date(Date.now() + 8 * 86_400_000).toISOString().slice(0, 10);
      const res = await save(x, { '48': 1 }, { week: later }).expect(400);
      expect(res.body.code).toBe('WEEK_NOT_STARTED');
      await save(x, { '48': 1 }, { week: '2019-02-30' }).expect(400);
    });
  });

  it('rule 17: the card says which step is not finished yet', async () => {
    const made = await madeTo(5, 'TROUSERS', { '48': 2 });
    const list = stepsOf(5, 'TROUSERS');
    const at5 = () => w.cardAt(made.s.id, 5, 'TROUSERS') as Promise<{ step?: unknown } | undefined>;
    expect((await at5())?.step).toMatchObject({ no: 1, of: 5, open: 5 });
    for (const s of list)
      await save({ ...made, ...(await staffed(s.id)) }, { '48': 1 }).expect(200);
    expect((await at5())?.step).toMatchObject({ no: 1, of: 5 });
    for (const s of list.slice(0, 2))
      await save({ ...made, ...(await staffed(s.id)) }, { '48': 1 }).expect(200);
    expect((await at5())?.step).toMatchObject({ no: 3, of: 5, open: 3 });
    // Not finished, and still handed over.
    await w.move(made.s.id, made.model, 'TROUSERS', 5, 6, { '48': 2 }).expect(200);
    // Trousers have no steps at the craftsmen.
    const four = await madeTo(4, 'TROUSERS');
    expect(await w.cardAt(four.s.id, 4, 'TROUSERS')).toMatchObject({ step: null });
  });

  describe('PS-26 access', () => {
    it('refuses another factory, and a user without the key', async () => {
      const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[0].id)) };
      const sheet = `/output/weekly?factoryId=${w.f.F1}&stageId=${w.stage(4)}&part=JACKET`;
      await w.get(sheet, w.other).expect(403);
      await w.get(`/output/summary?factoryId=${w.f.F1}`, w.other).expect(403);
      await save(x, { '48': 1 }, {}, w.other).expect(403);
      await put(x.m.id, null, w.other).expect(403);
      const { body } = await w.get('/output/summary', w.other).expect(200);
      expect(body.shares.every((r: { factoryId: string }) => r.factoryId === w.f.F2)).toBe(true);

      const keeper = await w.person('storekeeper', 'F1');
      await w.get(sheet, keeper).expect(403);
      await w.get('/output/summary', keeper).expect(403);
      await save(x, { '48': 1 }, {}, keeper).expect(403);
      await put(x.m.id, null, keeper).expect(403);
    });

    it('refuses a machine of one factory on the series of another', async () => {
      const made = await madeTo(4);
      const m = await machine(stepsOf(4, 'JACKET')[0].id, w.f.F2);
      const res = await save({ ...made, m }, { '48': 1 }, {}, w.owner).expect(400);
      expect(res.body.code).toBe('OTHER_FACTORY');
    });

    it('audits every number, and no answer carries a price', async () => {
      const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[0].id)) };
      const where = { entityType: 'ProductionOutput', factoryId: w.f.F1 };
      const before = await auditCount(prisma, where);
      const saved = await save(x, { '48': 1 }).expect(200);
      expect(await auditCount(prisma, where)).toBe(before + 1);
      const answers = [saved.body, await weekly(x, 4), (await w.get('/output/summary')).body];
      expect(JSON.stringify(answers)).not.toMatch(/"[^"]*(price|cost|wage|value|amount)[^"]*":/i);
    });

    it('the ledger cannot be changed or deleted in the database', async () => {
      const x = { ...(await madeTo(4)), ...(await staffed(stepsOf(4, 'JACKET')[0].id)) };
      await save(x, { '48': 1 }).expect(200);
      for (const sql of [
        'UPDATE production_outputs SET note = note',
        'DELETE FROM production_outputs',
        'TRUNCATE production_outputs CASCADE',
      ])
        await expect(prisma.$executeRawUnsafe(sql)).rejects.toThrow();
    });
  });
});
