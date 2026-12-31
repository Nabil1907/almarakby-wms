import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { auditCount, createApp } from './helpers';
import {
  loadExample,
  wageWorld,
  type Craftsman,
  type Person,
  type WageWorld,
} from './wages-helpers';
import { example } from './wages-helpers';

/** WG-05 to WG-09. The Thursday of the example week, at noon. */
describe('wages: pocket money and advances (e2e)', () => {
  const prisma = new PrismaClient();
  const [THURSDAY, SATURDAY] = ['2026-12-31', '2026-12-26'];
  let app: INestApplication;
  let w: WageWorld;
  let people: Record<string, Craftsman>;
  let accountant: Person;
  let clerk: Person;
  let clerkOfOther: Person;

  beforeAll(async () => {
    app = await createApp();
    w = await wageWorld(app, prisma, `${THURSDAY}T12:00:00+02:00`);
    people = await loadExample(w);
    accountant = await w.person('accountant');
    const only = await w.roleOf('wages.advance');
    clerk = await w.person(only, w.mine.code);
    clerkOfOther = await w.person(only, w.other.code);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const day = (d?: string, who = accountant, factoryId = w.mine.id) =>
    w.send(who, 'get', `/advances?factoryId=${factoryId}${d ? `&day=${d}` : ''}`);
  const row = async (name: string, d?: string, who = accountant) =>
    (await day(d, who)).body.rows.find((r: { id: string }) => r.id === people[name].id);
  const save = (d: string, changes: object[], who = accountant, factoryId = w.mine.id) =>
    w.send(who, 'put', '/advances', { factoryId, day: d, changes });
  const live = (name: string, d: string) =>
    prisma.wageAdvance.findMany({
      where: {
        workerId: people[name].id,
        takenOn: new Date(`${d}T00:00:00Z`),
        cancelledAt: null,
      },
    });

  it('opens on today with the Thursday of the example week', async () => {
    const { body } = await day();
    expect([body.day, body.week]).toEqual([THURSDAY, { from: SATURDAY, to: '2027-01-01' }]);
    expect(body.days.map((d: { isOff: boolean }) => d.isOff)).toEqual([
      false,
      true,
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(body.days.map((d: { canOpen: boolean }) => d.canOpen)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(body.rows).toHaveLength(10);
    const sum = { pay: 0, taken: 0 };
    for (const c of example.craftsmen) {
      const r = await row(c.name);
      const want = c.expected.thursdayBeforeTodaysMoney;
      const before = Number(r.pay.before);
      expect({
        name: r.name,
        piecePay: r.pay.piecePay && Number(r.pay.piecePay),
        takenBefore: Number(r.weekTaken) + Math.max(0, -before),
        left: r.pay.left && Number(r.pay.left),
      }).toEqual({ name: c.name, ...want });
      sum.pay += Number(r.pay.piecePay ?? 0);
      sum.taken += Number(r.weekTaken);
    }
    expect(sum).toEqual({ pay: 13840, taken: 5400 });
    expect((await row('نادر')).stations).toEqual([
      { kind: 'MACHINE', code: '3' },
      { kind: 'MACHINE', code: '8' },
    ]);
    expect((await row('طارق')).usual).toBe('100.00');
    expect((await row('حسن')).pocket).toEqual({ amount: '150.00', settledOn: null });
  });

  it('without wages.view the answer holds no pay at all', async () => {
    const res = await day(undefined, clerk);
    expect(res.status).toBe(200);
    const keys = ['id', 'name', 'isActive', 'stations', 'pocket', 'advance', 'usual', 'weekTaken'];
    for (const r of res.body.rows)
      expect(Object.keys(r).sort()).toEqual([...keys, 'paidOn'].sort());
    // Nor does old money, which is worked out from the pay: only this week's own.
    expect((await row('نادر', undefined, clerk)).weekTaken).toBe('600.00');
    expect(JSON.stringify(res.body)).not.toMatch(/piecePay|left|before|price/i);
  });

  it('one save for many; an amount that changes is a new row, and zero takes it away', async () => {
    const saved = await save('2026-12-27', [
      w.change(people['حسن'], '100'),
      w.change(people['كمال'], '75.50'),
      w.change(people['كمال'], '300', '0', 'ADVANCE'),
    ]);
    expect([saved.status, saved.body]).toEqual([200, { saved: 3 }]);
    expect((await row('كمال', '2026-12-27')).advance.amount).toBe('300.00');

    await save('2026-12-27', [
      w.change(people['حسن'], '120', '100'),
      w.change(people['كمال'], '0', '300', 'ADVANCE'),
    ]);
    expect((await live('حسن', '2026-12-27')).map((a) => a.amount.toFixed(2))).toEqual(['120.00']);
    expect((await live('كمال', '2026-12-27')).map((a) => a.kind)).toEqual(['POCKET']);
    const old = await prisma.wageAdvance.findFirstOrThrow({
      where: { workerId: people['حسن'].id, amount: '100', cancelledAt: { not: null } },
    });
    expect([old.cancelledById, old.cancelReason]).toEqual([accountant.id, 'اتغيّر إلى 120.00']);
    expect(await auditCount(prisma, { entityType: 'WageAdvance' })).toBe(5);
    await save('2026-12-27', [
      w.change(people['حسن'], '0', '120'),
      w.change(people['كمال'], '0', '75.5'),
    ]);
  });

  it('the same save twice writes once; the same id with another amount is refused', async () => {
    const once = w.change(people['منى'], '50');
    await save('2026-12-27', [once]);
    expect((await save('2026-12-27', [once])).body).toEqual({ saved: 0 });
    expect(await live('منى', '2026-12-27')).toHaveLength(1);
    const reused = await save('2026-12-27', [{ ...once, amount: '70', loaded: '50' }]);
    expect(reused.body.code).toBe('REQUEST_REUSED');
    const gone = w.change(people['منى'], '0', '50');
    await save('2026-12-27', [gone]);
    expect((await save('2026-12-27', [gone])).status).toBe(200);
    expect(await live('منى', '2026-12-27')).toHaveLength(0);
  });

  it('WG-07: two people edit the same day, and the second is refused with nothing saved', async () => {
    const first = await save('2026-12-27', [w.change(people['سعيد'], '200')]);
    const second = await save(
      '2026-12-27',
      [w.change(people['طارق'], '90'), w.change(people['سعيد'], '150')],
      w.owner,
    );
    expect([first.status, second.status, second.body.code]).toEqual([200, 409, 'ADVANCE_CHANGED']);
    expect(second.body.details).toEqual({ workers: ['سعيد'] });
    expect(second.body.message).toContain('سعيد');
    expect(await live('طارق', '2026-12-27')).toHaveLength(0);

    // At the very same moment too: one of them wins.
    const both = await w.sendTogether(
      ['110', '120'].map((n) => [
        accountant,
        'put',
        '/advances',
        {
          factoryId: w.mine.id,
          day: '2026-12-27',
          changes: [w.change(people['رمضان'], n)],
        },
      ]),
    );
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await live('رمضان', '2026-12-27')).toHaveLength(1);
  });

  it('refuses the days to come, those before pay starts, and what is not an amount', async () => {
    const hasan = w.change(people['حسن'], '10');
    expect((await save('2027-01-01', [hasan])).body.code).toBe('FUTURE_DATE');
    expect((await save('2026-12-18', [hasan])).body.code).toBe('BEFORE_WAGES');
    expect((await day('2026-12-18')).body.code).toBe('BEFORE_WAGES');
    expect((await day('2027-01-01')).body.code).toBe('FUTURE_DATE');
    for (const amount of ['-5', '1.005', 'x'])
      expect((await save(THURSDAY, [{ ...hasan, amount }])).status).toBe(400);
    expect((await save(THURSDAY, [hasan, w.change(people['حسن'], '20')])).status).toBe(400);
  });

  it('one factory sees and writes nothing of the other', async () => {
    const [foreign] = [await w.craftsman('غريب', [{ code: '1', step: 'طبق' }], w.other.id)];
    expect((await day(undefined, clerkOfOther)).status).toBe(403);
    expect((await day(undefined, clerk, w.other.id)).status).toBe(403);
    expect((await save(THURSDAY, [w.change(foreign, '10')], clerk, w.other.id)).status).toBe(403);
    // Someone of the other factory under the name of one's own.
    const mixed = await save(THURSDAY, [w.change(foreign, '10')], clerk);
    expect(mixed.body.code).toBe('WORKER_NOT_FOUND');
    expect((await day()).body.rows.map((r: { name: string }) => r.name)).not.toContain('غريب');
  });

  it('someone who was stopped stays on the days of their work, and is not on the next week', async () => {
    const gone = await w.craftsman('موقوف', [{ code: '77', step: 'طبق' }]);
    await w.made(gone, '2026-12-28', 'طبق', 3);
    await prisma.worker.update({ where: { id: gone.id }, data: { isActive: false } });
    const seen = async (d: string) =>
      (await day(d)).body.rows.some((r: { id: string }) => r.id === gone.id);
    expect([await seen('2026-12-27'), await seen(THURSDAY)]).toEqual([false, true]);
  });

  it('the database itself keeps an entry as it was written', async () => {
    const [a] = await live('حسن', THURSDAY);
    await expect(
      prisma.wageAdvance.update({ where: { id: a.id }, data: { amount: 1 } }),
    ).rejects.toThrow(/only be cancelled/);
    await expect(prisma.wageAdvance.delete({ where: { id: a.id } })).rejects.toThrow(/append-only/);
  });
});
