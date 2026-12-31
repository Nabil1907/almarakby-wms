import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createApp, http } from './helpers';
import { at } from './production-helpers';
import { wageWorld, type Craftsman, type Person, type WageWorld } from './wages-helpers';

/** 2019-01-05 is a Saturday: the week of 2018-12-29 is being paid, and pay started with it. */
describe('wages: rules of the payday (e2e)', () => {
  const prisma = new PrismaClient();
  const [WEEK, NEXT] = ['2018-12-29', '2019-01-05'];
  let app: INestApplication;
  let w: WageWorld;

  beforeAll(async () => {
    app = await createApp();
    w = await wageWorld(app, prisma, `${NEXT}T10:00:00+02:00`);
    await w.startFrom(WEEK);
    await w.setPrices(WEEK, { طبق: '7.25', قلب: 10 });
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  let code = 0;
  const maker = (name = `صنايعي ${++code}`, factoryId = w.mine.id) =>
    w.craftsman(
      name,
      [
        { code: String(++code), step: 'طبق' },
        { code: String(++code), step: 'قلب' },
      ],
      factoryId,
    );
  const row = async (c: Craftsman, week = WEEK) =>
    (await w.send(w.owner, 'get', `/payday?factoryId=${w.mine.id}&week=${week}`)).body.rows.find(
      (r: { id: string }) => r.id === c.id,
    );
  const body = (c: Craftsman, net: string, id = randomUUID()) => ({
    factoryId: w.mine.id,
    week: WEEK,
    people: [{ id, workerId: c.id, net }],
  });
  const links = (c: Craftsman) =>
    prisma.wageSettlementOutput.count({ where: { isLive: true, output: { workerId: c.id } } });

  it('11: piastres are exact, through the payment too', async () => {
    const c = await maker();
    await w.made(c, '2018-12-30', 'طبق', 13);
    await w.took(c, '2018-12-31', '0.10');
    await w.took(c, '2019-01-01', '0.20');
    expect(await row(c)).toMatchObject({ piecePay: '94.25', pocketMoney: '0.30', net: '93.95' });
    expect((await w.send(w.owner, 'post', '/settlements', body(c, '93.95'))).status).toBe(200);
    expect(await row(c)).toMatchObject({ net: '93.95', state: 'PAID' });
  });

  it('10: nothing from before the start week ever counts', async () => {
    const c = await maker();
    await w.made(c, '2018-12-28', 'قلب', 50);
    await w.took(c, '2018-12-27', 300);
    expect(await row(c)).toBeUndefined();
    await w.made(c, '2018-12-29', 'قلب', 1);
    expect(await row(c)).toMatchObject({ before: '0.00', net: '10.00' });
    const older = `/payday?factoryId=${w.mine.id}&week=2018-12-22`;
    expect((await w.send(w.owner, 'get', older)).body.code).toBe('BEFORE_WAGES');
    await w.send(w.owner, 'post', '/settlements', body(c, '10'));
    // And now that someone was paid, the start stays where it is.
    const moved = await w.send(w.owner, 'put', '/setup/start-week', { startWeek: NEXT });
    expect(moved.body.code).toBe('WAGES_STARTED');
  });

  it('6: the same craftsman paid twice at the same moment is paid once', async () => {
    const c = await maker();
    await w.made(c, '2018-12-30', 'قلب', 3);
    const two = await w.sendTogether([
      [w.owner, 'post', '/settlements', body(c, '30')],
      [w.owner, 'post', '/settlements', body(c, '30')],
    ]);
    expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(two.find((r) => r.status === 409)!.body.code).toBe('ALREADY_PAID');

    const d = await maker();
    await w.made(d, '2018-12-30', 'قلب', 3);
    const once = body(d, '30');
    const same = await w.sendTogether([
      [w.owner, 'post', '/settlements', once],
      [w.owner, 'post', '/settlements', once],
    ]);
    expect(same.map((r) => r.status)).toEqual([200, 200]);
    expect(await prisma.wageSettlement.count({ where: { workerId: d.id } })).toBe(1);
  });

  it('two paydays of the same people in another order do not block each other', async () => {
    const both = [await maker(), await maker()];
    for (const c of both) await w.made(c, '2018-12-30', 'قلب', 2);
    const all = (people: Craftsman[]) => ({
      ...body(both[0], '20'),
      people: people.map((c) => ({ id: randomUUID(), workerId: c.id, net: '20' })),
    });
    const two = await w.sendTogether([
      [w.owner, 'post', '/settlements', all(both)],
      [w.owner, 'post', '/settlements', all([...both].reverse())],
    ]);
    expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('output that is being saved during a payment ends up in it or open, never lost or twice', async () => {
    const c = await maker();
    await w.made(c, '2018-12-30', 'قلب', 4);
    // A count that is written but not committed yet, as when both buttons are pressed together.
    let commit = () => {};
    const held = new Promise<void>((done) => (commit = done));
    let written = () => {};
    const isWritten = new Promise<void>((done) => (written = done));
    const first = await prisma.productionOutput.findFirstOrThrow({ where: { workerId: c.id } });
    const saving = prisma.$transaction(
      async (tx) => {
        const { id: _id, seq: _seq, ...copy } = first;
        await tx.productionOutput.create({
          data: { ...copy, qty: 6, clientRequestId: randomUUID() },
        });
        written();
        await held;
      },
      { timeout: 20_000 },
    );
    await isWritten;
    const paying = w.send(w.owner, 'post', '/settlements', body(c, '40'));
    const early = await Promise.race([
      paying.then(() => 'answered'),
      new Promise((done) => setTimeout(() => done('waiting'), 600)),
    ]);
    expect(early).toBe('waiting'); // It waits for the count instead of paying without it.
    commit();
    await saving;
    const res = await paying;
    expect([res.status, res.body.code]).toEqual([409, 'PAY_CHANGED']);
    expect(await links(c)).toBe(0);
    expect((await w.send(w.owner, 'post', '/settlements', body(c, '100'))).status).toBe(200);
    expect(await links(c)).toBe(2);
    await w.made(c, '2019-01-03', 'قلب', 1); // Written after: open for the next one.
    expect(await row(c, NEXT)).toMatchObject({ before: '10.00', net: '10.00' });
  });

  it('someone who was stopped is still paid', async () => {
    const c = await maker();
    await w.made(c, '2018-12-30', 'قلب', 1);
    await prisma.worker.update({ where: { id: c.id }, data: { isActive: false } });
    expect(await row(c)).toMatchObject({ net: '10.00', isActive: false, state: 'DUE' });
    expect((await w.send(w.owner, 'post', '/settlements', body(c, '10'))).status).toBe(200);
  });

  it('two people with one name, in the two factories, have two accounts', async () => {
    const [here, there] = [await maker('حسن علي'), await maker('حسن علي', w.other.id)];
    await w.made(here, '2018-12-30', 'قلب', 1);
    await w.made(there, '2018-12-30', 'قلب', 2);
    expect((await row(here)).net).toBe('10.00');
    const theirs = await w.send(w.owner, 'get', `/workers/${there.id}/statement`);
    expect(theirs.body.account.net).toBe('20.00');
    // In one factory too, once the first of them was stopped.
    await prisma.worker.update({ where: { id: here.id }, data: { isActive: false } });
    const after = await maker('حسن علي');
    await w.made(after, '2018-12-30', 'قلب', 3);
    expect([(await row(here)).net, (await row(after)).net]).toEqual(['10.00', '30.00']);
  });

  it('an account of zero is not paid and nothing of it is closed', async () => {
    const c = await maker();
    await w.made(c, '2018-12-30', 'قلب', 5);
    await w.took(c, '2018-12-30', 50);
    expect(await row(c)).toMatchObject({ net: '0.00', state: 'ZERO' });
    const res = await w.send(w.owner, 'post', '/settlements', body(c, '0'));
    expect(res.body.code).toBe('PAY_CHANGED');
    expect(await row(c, NEXT)).toBeUndefined();
    await w.made(c, '2019-01-05', 'قلب', 1);
    expect(await row(c, NEXT)).toMatchObject({ before: '0.00', net: '10.00' });
  });

  it('a settled entry of pocket money can only be read; a new one on that day waits for the next payday', async () => {
    const c = await maker();
    await w.made(c, '2018-12-30', 'قلب', 9);
    await w.took(c, '2018-12-31', 40);
    await w.send(w.owner, 'post', '/settlements', body(c, '50'));
    const path = `/advances?factoryId=${w.mine.id}&day=2018-12-31`;
    const seen = (await w.send(w.owner, 'get', path)).body.rows.find(
      (r: { id: string }) => r.id === c.id,
    );
    expect(seen).toMatchObject({ pocket: { amount: '40.00', settledOn: NEXT }, paidOn: NEXT });
    const save = (change: object) =>
      w.send(w.owner, 'put', '/advances', {
        factoryId: w.mine.id,
        day: '2018-12-31',
        changes: [change],
      });
    expect((await save(w.change(c, '60', '40'))).body.code).toBe('ADVANCE_SETTLED');
    expect((await save(w.change(c, '15', '0', 'ADVANCE'))).status).toBe(200);
    expect(await row(c)).toMatchObject({ net: '50.00', state: 'PAID', advances: '0.00' });
    expect(await row(c, NEXT)).toMatchObject({ before: '-15.00', state: 'CARRIED' });
    const { body: next } = await w.send(w.owner, 'get', `/workers/${c.id}/statement?week=${NEXT}`);
    expect(next.before.money[0]).toMatchObject({ kind: 'ADVANCE', correctsWeek: WEEK });
  });

  it('13: who may call what, and one factory sees nothing of the other', async () => {
    const mine = await maker('بتاعنا');
    const theirs = await maker('بتاعهم', w.other.id);
    await w.made(theirs, '2018-12-30', 'قلب', 1);
    const only = await w.roleOf('wages.advance');
    const who: Record<string, Person> = {
      owner: w.owner,
      accountant: await w.person('accountant'),
      manager: await w.person('warehouse_manager'),
      keeper: await w.person('storekeeper'),
      boss: await w.person('production_supervisor', w.mine.code),
      clerk: await w.person(only, w.mine.code),
    };
    const f = `factoryId=${w.mine.id}`;
    const nobody = randomUUID();
    const price = { fromWeek: WEEK, prices: [{ stepId: w.step('طبق'), price: '7.25' }] };
    const calls: [string, 'get' | 'post' | 'put', string, object | undefined, string[]][] = [
      ['setup', 'get', '/setup', undefined, ['owner', 'accountant', 'clerk']],
      ['start week', 'put', '/setup/start-week', { startWeek: WEEK }, ['owner']],
      ['prices', 'get', '/prices', undefined, ['owner', 'accountant']],
      ['check prices', 'post', '/prices/check', price, ['owner']],
      ['save prices', 'put', '/prices', price, ['owner']],
      ['day', 'get', `/advances?${f}`, undefined, ['owner', 'accountant', 'clerk']],
      [
        'save day',
        'put',
        '/advances',
        { factoryId: w.mine.id, day: NEXT, changes: [w.change(mine, '0')] },
        ['owner', 'accountant', 'clerk'],
      ],
      ['payday', 'get', `/payday?${f}`, undefined, ['owner', 'accountant']],
      ['statement', 'get', `/workers/${mine.id}/statement`, undefined, ['owner', 'accountant']],
      ['pay', 'post', '/settlements', body(mine, '1'), ['owner', 'accountant']],
      [
        'cancel',
        'post',
        `/settlements/${nobody}/cancel`,
        { reason: 'تجربة' },
        ['owner', 'accountant'],
      ],
    ];
    for (const [name, method, path, sent, allowed] of calls)
      for (const [key, person] of Object.entries(who)) {
        const { status } = await w.send(person, method, path, sent);
        expect([name, key, status !== 403]).toEqual([name, key, allowed.includes(key)]);
      }

    const here = await w.person('accountant', w.mine.code);
    const paths = [
      `/payday?factoryId=${w.other.id}`,
      `/advances?factoryId=${w.other.id}`,
      `/workers/${theirs.id}/statement`,
    ];
    for (const path of paths) expect((await w.send(here, 'get', path)).status).toBe(403);
    const pay = { ...body(theirs, '10'), factoryId: w.other.id };
    expect((await w.send(here, 'post', '/settlements', pay)).status).toBe(403);
    expect((await w.send(here, 'post', '/settlements', body(theirs, '10'))).body.code).toBe(
      'WORKER_NOT_FOUND',
    );
    const paidThere = await w.send(w.owner, 'post', '/settlements', pay);
    expect(paidThere.status).toBe(200);
    const stop = `/settlements/${pay.people[0].id}/cancel`;
    expect((await w.send(here, 'post', stop, { reason: 'تجربة' })).status).toBe(403);
    const made = async (person: Person) =>
      (await w.send(person, 'get', `/prices?fromWeek=${WEEK}`)).body.steps.find(
        (s: { id: string }) => s.id === w.step('قلب'),
      ).made;
    // The 2 and the 1 that were made in the other factory.
    expect((await made(w.owner)) - (await made(here))).toBe(3);
  });

  it('no route of production answers with a price or pay', async () => {
    const boss = await w.person('production_supervisor', w.mine.code);
    for (const path of [
      'board',
      `output/summary?week=${WEEK}`,
      'workers',
      'workstations',
      'stages',
    ]) {
      const res = await at(w.clock.now, async () =>
        http(app).get(`/production/${path}`).set(boss.auth),
      );
      expect([path, res.status]).toEqual([path, 200]);
      expect(JSON.stringify(res.body)).not.toMatch(/price|wage|salary|"pay|amount/i);
    }
  });
});
