import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { auditCount, createApp } from './helpers';
import { example, loadExample, wageWorld, type Craftsman, type WageWorld } from './wages-helpers';

/** WG-10 to WG-15 on the example week: the Saturday it is paid, then the Saturday after. */
describe('wages: the example week, paid (e2e)', () => {
  const prisma = new PrismaClient();
  const WEEK = example.week.from;
  const NEXT = '2027-01-02';
  let app: INestApplication;
  let w: WageWorld;
  let people: Record<string, Craftsman>;

  beforeAll(async () => {
    app = await createApp();
    w = await wageWorld(app, prisma, `${example.week.payday}T10:00:00+02:00`);
    people = await loadExample(w);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  type Row = Record<string, string | number | null> & {
    id: string;
    net: string | null;
    settlement: { id: string; isLatest: boolean; payday: string } | null;
  };
  const list = async (week?: string) => {
    const path = `/payday?factoryId=${w.mine.id}${week ? `&week=${week}` : ''}`;
    const res = await w.send(w.owner, 'get', path);
    expect(res.status).toBe(200);
    return res.body;
  };
  const row = async (name: string, week?: string): Promise<Row> =>
    (await list(week)).rows.find((r: Row) => r.id === people[name].id);
  const statement = async (name: string, week: string) =>
    (await w.send(w.owner, 'get', `/workers/${people[name].id}/statement?week=${week}`)).body;
  const figures = (r: Row) => ({
    pieces: r.pieces,
    piecePay: r.piecePay && Number(r.piecePay),
    pocketMoney: Number(r.pocketMoney),
    advances: Number(r.advances),
    before: r.before && Number(r.before),
    net: r.net && Number(r.net),
    state: r.state,
  });
  const payBody = (rows: { id: string; net: unknown }[], week = WEEK) => ({
    factoryId: w.mine.id,
    week,
    people: rows.map((r) => ({ id: randomUUID() as string, workerId: r.id, net: String(r.net) })),
  });
  const due = async (week?: string) =>
    (await list(week)).rows.filter((r: Row) => r.state === 'DUE') as Row[];

  it('1: gives exactly the expected answers', async () => {
    const body = await list();
    expect([body.week, body.payday, body.isPayable]).toEqual([
      { from: WEEK, to: example.week.to },
      example.week.payday,
      true,
    ]);
    // In the order of the machines, as in the example.
    expect(body.rows.map((r: Row) => ({ name: r.name, ...figures(r) }))).toEqual(
      example.craftsmen.map((c) => ({ name: c.name, ...c.expected.payday })),
    );
    const { totals } = body;
    expect({
      pieces: totals.pieces,
      piecePay: Number(totals.piecePay),
      pocketMoney: Number(totals.pocketMoney),
      advances: Number(totals.advances),
      toPay: Number(totals.toPay),
      craftsmenToPay: totals.toPayPeople,
    }).toEqual(example.expectedTotals);
    expect(body.missing).toEqual([
      {
        step: expect.objectContaining({ nameAr: 'البنات', group: '4-JACKET' }),
        workers: ['ميرفت'],
      },
    ]);
  });

  it('the statement of a week: the work, the money, and what stands behind the old figure', async () => {
    const mahmoud = await statement('محمود', WEEK);
    expect(
      mahmoud.work.map((l: Record<string, unknown>) => [
        l.day,
        l.seriesNo,
        l.qty,
        l.price,
        l.amount,
      ]),
    ).toEqual([
      ['2026-12-28', 'S2', 52, '16.00', '832.00'],
      ['2026-12-30', 'S5', 48, '16.00', '768.00'],
      ['2026-12-31', 'S6', 40, '16.00', '640.00'],
      ['2027-01-01', 'S7', 20, '16.00', '320.00'],
    ]);
    expect(mahmoud.money).toHaveLength(5);
    expect(mahmoud.account.net).toBe('1460.00');
    expect(mahmoud.before).toEqual({ work: [], money: [] });
    expect((await statement('نادر', WEEK)).before.money).toEqual([
      { day: '2026-12-24', kind: 'POCKET', amount: '150.00', correctsWeek: null },
    ]);
    expect((await statement('ميرفت', WEEK)).work[0]).toMatchObject({ price: null, amount: null });
  });

  it('7: an expected net that is out of date pays nobody, and names who changed', async () => {
    const rows = await due();
    const body = payBody(rows);
    const who = body.people.find((p) => p.workerId === people['حسن'].id)!;
    who.net = '1700';
    const res = await w.send(w.owner, 'post', '/settlements', body);
    expect([res.status, res.body.code, res.body.details]).toEqual([
      409,
      'PAY_CHANGED',
      { workers: ['حسن'] },
    ]);
    // Neither can a debt be paid, nor an account without a price, nor another week.
    for (const name of ['رجب', 'ميرفت']) {
      const one = payBody([{ id: people[name].id, net: '10' }]);
      expect((await w.send(w.owner, 'post', '/settlements', one)).body.code).toBe('PAY_CHANGED');
    }
    const running = await w.send(w.owner, 'post', '/settlements', payBody(rows, NEXT));
    expect(running.body.code).toBe('NOT_THE_PAY_WEEK');
    expect(await prisma.wageSettlement.count()).toBe(0);
  });

  it('2: the 8 are paid in one go, and the next week starts with the debt of رجب alone', async () => {
    const body = payBody(await due());
    const paid = await w.send(w.owner, 'post', '/settlements', body);
    expect([paid.status, paid.body]).toEqual([200, { people: 8, net: '10806.00' }]);
    // The same request again is the same payment.
    expect((await w.send(w.owner, 'post', '/settlements', body)).body).toEqual(paid.body);
    expect(await prisma.wageSettlement.count()).toBe(8);
    expect(await auditCount(prisma, { entityType: 'WageSettlement' })).toBe(8);

    const now = await list();
    expect(now.totals).toMatchObject({ toPay: '10806.00', paid: '10806.00', piecePay: '17036.00' });
    expect(now.rows.filter((r: Row) => r.state === 'PAID')).toHaveLength(8);

    const next = await list(NEXT);
    expect(next.rows.map((r: Row) => [r.name, r.before, r.net, r.state])).toEqual([
      ['رجب', '-220.00', '-220.00', 'CARRIED'],
      ['ميرفت', null, null, 'MISSING_PRICE'],
    ]);
  });

  it('a paid person is not paid again, and the same id with other content is refused', async () => {
    const hasan = await row('حسن');
    const again = await w.send(w.owner, 'post', '/settlements', payBody([hasan]));
    expect([again.status, again.body.code]).toEqual([409, 'ALREADY_PAID']);
    const reused = payBody([{ id: people['كمال'].id, net: '1512' }]);
    reused.people[0].id = hasan.settlement!.id;
    const res = await w.send(w.owner, 'post', '/settlements', reused);
    expect([res.status, res.body.code]).toEqual([409, 'REQUEST_REUSED']);
  });

  it('3 and 5: a missing price can still be added, and no price changes what was paid', async () => {
    const before = (await list()).rows.filter((r: Row) => r.state === 'PAID');
    await w.setPrices(WEEK, { البنات: 20 });
    expect(figures(await row('ميرفت'))).toMatchObject({ piecePay: 880, net: 680, state: 'DUE' });
    const check = await w.send(w.owner, 'post', '/prices/check', {
      fromWeek: WEEK,
      prices: [{ stepId: w.step('جيب بره'), price: '20' }],
    });
    expect(check.body).toEqual({ alreadyPaid: 1 });
    await w.setPrices(WEEK, { 'جيب بره': 20, 'تركيب لياقه': 20 });
    expect((await list()).rows.filter((r: Row) => r.state === 'PAID')).toEqual(before);
    expect((await statement('حسن', WEEK)).work[0]).toMatchObject({ price: '14.00' });
    // Back to what it was, for the corrections below.
    await w.setPrices(WEEK, { 'جيب بره': 14, 'تركيب لياقه': 16 });
  });

  it('4: a correction to the paid week leaves it as it is and goes to the next payday', async () => {
    const paidRow = await row('محمود');
    const paidStatement = await statement('محمود', WEEK);
    await w.made(people['محمود'], '2026-12-31', 'تركيب لياقه', 5, { series: 6 });
    expect(figures(await row('محمود', NEXT))).toMatchObject({ before: 80, net: 80, state: 'DUE' });

    // Down, off a row that was paid at 16, while the price is another by now.
    await w.setPrices(WEEK, { 'تركيب لياقه': 30 });
    const settled = await prisma.productionOutput.findFirstOrThrow({
      where: { workerId: people['محمود'].id, qty: 48 },
    });
    await w.made(people['محمود'], '2026-12-30', 'تركيب لياقه', -8, {
      series: 5,
      reverses: settled.id,
    });
    await w.setPrices(WEEK, { 'تركيب لياقه': 16 });
    expect(figures(await row('محمود', NEXT))).toMatchObject({ before: -48, net: -48 });
    const next = await statement('محمود', NEXT);
    expect(
      next.before.work.map((l: Record<string, unknown>) => [l.qty, l.price, l.correctsWeek]),
    ).toEqual([
      [-8, '16.00', WEEK],
      [5, '16.00', WEEK],
    ]);
    expect(await row('محمود')).toEqual(paidRow);
    expect(await statement('محمود', WEEK)).toEqual(paidStatement);
  });

  it('8 and 9: a payment that is cancelled opens its rows; whoever skips a payday gets both weeks', async () => {
    const tarek = await row('طارق');
    const cancel = (id: string, reason = 'اتصرف غلط') =>
      w.send(w.owner, 'post', `/settlements/${id}/cancel`, { reason });
    expect((await cancel(tarek.settlement!.id, ' ')).status).toBe(400);
    expect((await cancel(tarek.settlement!.id)).status).toBe(200);
    expect((await cancel(tarek.settlement!.id)).body.code).toBe('ALREADY_CANCELLED');
    expect(await row('طارق')).toMatchObject({ net: '1100.00', state: 'DUE', settlement: null });
    expect((await statement('طارق', WEEK)).cancelled).toEqual([
      expect.objectContaining({ net: '1100.00', reason: 'اتصرف غلط' }),
    ]);
    // It cannot be sent again under its old id.
    const old = payBody([tarek]);
    old.people[0].id = tarek.settlement!.id;
    expect((await w.send(w.owner, 'post', '/settlements', old)).body.code).toBe('REQUEST_REUSED');
    await w.send(w.owner, 'post', '/settlements', payBody([tarek]));
    const again = await row('طارق');
    expect(again).toMatchObject({ net: '1100.00', state: 'PAID' });

    // منى was paid too, but did not take it: cancelled, and the week after both are paid together.
    await cancel((await row('منى')).settlement!.id, 'ماجتش');
    await w.made(people['منى'], '2027-01-04', 'قلب', 10);
    await w.took(people['منى'], '2027-01-02', 20); // Taken on the payday itself: money of the new week.
    await w.made(people['طارق'], '2027-01-04', 'طبق', 30);
    w.clock.now = '2027-01-09T10:00:00+02:00';
    w.owner.auth = (await w.person('owner')).auth;

    expect(figures(await row('منى', NEXT))).toMatchObject({
      pieces: 10,
      piecePay: 120,
      pocketMoney: 20,
      before: 1280,
      net: 1380,
      state: 'DUE',
    });
    expect((await row('منى', WEEK)).state).toBe('CARRIED');
    const rows = (await due()).filter((r) => [people['منى'].id, people['طارق'].id].includes(r.id));
    expect((await w.send(w.owner, 'post', '/settlements', payBody(rows, NEXT))).status).toBe(200);
    expect(await row('منى', WEEK)).toMatchObject({
      state: 'PAID_LATER',
      net: '1280.00',
      settlement: { payday: '2027-01-09' },
    });

    // The older payment of someone paid twice stays.
    const older = await row('طارق', WEEK);
    expect(older.settlement!.isLatest).toBe(false);
    expect((await cancel(older.settlement!.id)).body.code).toBe('NOT_THE_LAST_PAYMENT');
  });

  it('the database itself keeps a payment as it was', async () => {
    const { settlement } = await row('حسن', WEEK);
    const where = { id: settlement!.id };
    const only = /only be cancelled/;
    await expect(prisma.wageSettlement.update({ where, data: { net: 1 } })).rejects.toThrow(only);
    await expect(prisma.wageSettlement.delete({ where })).rejects.toThrow(/append-only/);
    const link = await prisma.wageSettlementOutput.findFirstOrThrow({
      where: { settlementId: where.id },
    });
    await expect(
      prisma.wageSettlementOutput.update({ where: { id: link.id }, data: { price: 1 } }),
    ).rejects.toThrow(only);
    await expect(
      prisma.wageSettlementOutput.create({
        data: { settlementId: where.id, outputId: link.outputId, price: 1, amount: 1 },
      }),
    ).rejects.toThrow(/Unique constraint/);
  });
});
