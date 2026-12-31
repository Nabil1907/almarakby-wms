import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createApp } from './helpers';
import { wageWorld, type Craftsman, type WageWorld } from './wages-helpers';

/** 2017-01-07 is a Saturday: the week of 2016-12-31 is being paid, and pay started a week before it. */
describe('wages: a price of their own for a craftsman (e2e)', () => {
  const prisma = new PrismaClient();
  const [OLD, WEEK, NEXT] = ['2016-12-24', '2016-12-31', '2017-01-07'];
  let app: INestApplication;
  let w: WageWorld;
  let step: string;

  beforeAll(async () => {
    app = await createApp();
    w = await wageWorld(app, prisma, `${NEXT}T10:00:00+02:00`);
    step = w.step('طبق');
    await w.startFrom(OLD);
    // The database is shared with the other suites, so the price of the step is put in front of theirs.
    await w.setPrices(WEEK, { طبق: 10 });
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  let code = 0;
  const maker = (factoryId = w.mine.id) =>
    w.craftsman(`صنايعي ${++code}`, [{ code: String(code), step: 'طبق' }], factoryId);
  const row = async (c: Craftsman, week = WEEK) =>
    (await w.send(w.owner, 'get', `/payday?factoryId=${w.mine.id}&week=${week}`)).body.rows.find(
      (r: { id: string }) => r.id === c.id,
    );
  const own = (c: Craftsman, price: string | null, fromWeek = WEEK) => ({
    fromWeek,
    prices: [{ workerId: c.id, price }],
  });
  const give = (c: Craftsman, price: string | null, fromWeek = WEEK) =>
    w.send(w.owner, 'put', `/prices/${step}/workers`, own(c, price, fromWeek));
  const check = async (c: Craftsman, price: string | null) =>
    (await w.send(w.owner, 'post', `/prices/${step}/workers/check`, own(c, price))).body;
  const pay = (c: Craftsman, net: string) =>
    w.send(w.owner, 'post', '/settlements', {
      factoryId: w.mine.id,
      week: WEEK,
      people: [{ id: randomUUID(), workerId: c.id, net }],
    });

  it('two people on the same step are paid differently, and only from the week chosen', async () => {
    const [a, b] = [await maker(), await maker()];
    for (const c of [a, b]) {
      await w.made(c, '2016-12-26', 'طبق', 5);
      await w.made(c, '2017-01-01', 'طبق', 10);
    }
    expect((await give(a, '12.50')).status).toBe(200);
    // The week before keeps the price of the step.
    expect(await row(a)).toMatchObject({ piecePay: '125.00', before: '50.00', net: '175.00' });
    expect(await row(b)).toMatchObject({ piecePay: '100.00', before: '50.00', net: '150.00' });

    const list = (await w.send(w.owner, 'get', `/prices/${step}/workers?fromWeek=${WEEK}`)).body;
    const [x, y] = [a, b].map((c) => list.workers.find((p: { id: string }) => p.id === c.id));
    expect(list.price).toBe('10.00');
    expect(x).toMatchObject({ price: '12.50', made: 10, isOnStep: true });
    expect(y).toMatchObject({ price: null, made: 10 });

    // Another price of the step changes only the one without a price of their own.
    await w.setPrices(WEEK, { طبق: 11 });
    expect(await row(a)).toMatchObject({ piecePay: '125.00' });
    expect(await row(b)).toMatchObject({ piecePay: '110.00' });
    await w.setPrices(WEEK, { طبق: 10 });
  });

  it('goes back to the price of the step from a later week', async () => {
    const c = await maker();
    await w.made(c, '2017-01-01', 'طبق', 10);
    await w.made(c, '2017-01-07', 'طبق', 10);
    await give(c, '20');
    expect(await row(c, NEXT)).toMatchObject({ piecePay: '200.00', before: '200.00' });
    await give(c, null, NEXT);
    expect(await row(c, NEXT)).toMatchObject({ piecePay: '100.00', before: '200.00' });
    const log = await prisma.auditLog.count({
      where: { entityType: 'WageWorkerPrice', entityId: c.id },
    });
    expect(log).toBe(2);
  });

  it('a paid account keeps its price, and the check says who was paid', async () => {
    const c = await maker();
    await w.made(c, '2017-01-01', 'طبق', 10);
    expect(await check(c, '15')).toEqual({ alreadyPaid: 0 });
    await give(c, '15');
    expect((await pay(c, '150')).status).toBe(200);
    expect(await check(c, '18')).toEqual({ alreadyPaid: 1 });
    expect(await check(c, null)).toEqual({ alreadyPaid: 1 });
    expect(await check(c, '15')).toEqual({ alreadyPaid: 0 });
    await give(c, '18');
    expect(await row(c)).toMatchObject({ state: 'PAID', net: '150.00' });
    // Fewer pieces after the payment come off at the price that was paid.
    const first = await prisma.productionOutput.findFirstOrThrow({ where: { workerId: c.id } });
    await w.made(c, '2017-01-01', 'طبق', -2, { reverses: first.id });
    expect(await row(c, NEXT)).toMatchObject({ before: '-30.00' });
  });

  it('pays a step that has no price of its own', async () => {
    const c = await w.craftsman('بسعره بس', [{ code: String(++code), step: 'قلب' }]);
    const priced = await prisma.wagePrice.count({ where: { stepId: w.step('قلب') } });
    await w.made(c, '2017-01-01', 'قلب', 4);
    if (!priced) expect((await row(c)).state).toBe('MISSING_PRICE');
    await w.send(w.owner, 'put', `/prices/${w.step('قلب')}/workers`, own(c, '9'));
    expect(await row(c)).toMatchObject({ net: '36.00', state: 'DUE' });
  });

  it('refuses a zero, a week long gone, and someone who does not exist', async () => {
    const c = await maker();
    expect((await give(c, '0')).body.code).toBe('BAD_PRICE');
    expect((await give(c, '5', OLD)).body.code).toBe('PRICE_WEEK');
    expect((await give({ ...c, id: randomUUID() }, '5')).body.code).toBe('WORKER_NOT_FOUND');
  });

  it('only the owner writes it, and nobody sees the people of another factory', async () => {
    const [here, there] = [await maker(), await maker(w.other.id)];
    const path = `/prices/${step}/workers`;
    const accountant = await w.person('accountant', w.mine.code);
    const seen = await w.send(accountant, 'get', path);
    const ids = seen.body.workers.map((p: { id: string }) => p.id);
    expect(ids).toContain(here.id);
    expect(ids).not.toContain(there.id);
    expect((await w.send(accountant, 'put', path, own(here, '5'))).status).toBe(403);
    expect((await w.send(accountant, 'post', `${path}/check`, own(here, '5'))).status).toBe(403);
    for (const role of ['warehouse_manager', 'production_supervisor', 'storekeeper']) {
      const who = await w.person(role, w.mine.code);
      expect((await w.send(who, 'get', path)).status).toBe(403);
    }
  });
});
