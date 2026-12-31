import { weekOf } from '../production/production-days';
import { accountOf, priceBook, stepPriceBook, type PayMoney, type PayOutput } from './wage-account';

// 2030-01-05 is a Saturday.
const WEEK = weekOf('2030-01-05');
let n = 0;
const made = (qty: number, workDate: string, extra: Partial<PayOutput> = {}): PayOutput => ({
  id: String(++n),
  workerId: 'w',
  stepId: 'a',
  seriesId: 's',
  qty,
  workDate,
  settledPrice: null,
  ...extra,
});
const took = (amount: string, takenOn: string, kind: PayMoney['kind'] = 'POCKET'): PayMoney => ({
  id: String(++n),
  workerId: 'w',
  kind,
  amount,
  takenOn,
});
const text = (a: ReturnType<typeof accountOf>) => ({
  pieces: a.pieces,
  piecePay: a.piecePay?.toFixed(2) ?? null,
  pocketMoney: a.pocketMoney.toFixed(2),
  advances: a.advances.toFixed(2),
  before: a.before?.toFixed(2) ?? null,
  net: a.net?.toFixed(2) ?? null,
});

describe('the price of a step in a week', () => {
  const priceOf = stepPriceBook([
    { stepId: 'a', price: '12', fromWeek: '2030-01-19' },
    { stepId: 'a', price: '10', fromWeek: '2030-01-05' },
  ]);
  it.each([
    ['the week it starts from', '2030-01-05', '10'],
    ['a week after it, before the next price', '2030-01-12', '10'],
    ['the next price', '2030-01-19', '12'],
    ['long after', '2031-01-04', '12'],
    ['the first price also covers the weeks before it', '2029-12-29', '10'],
  ])('%s', (_name, week, price) => {
    expect(priceOf('a', week)?.toString()).toBe(price);
  });
  it('is unknown for a step that never had one', () => {
    expect(priceOf('b', '2030-01-05')).toBeNull();
  });
});

describe('a price of their own', () => {
  const own = (price: string | null, fromWeek: string) => ({
    workerId: 'w',
    stepId: 'a',
    price,
    fromWeek,
  });
  const priceOf = priceBook({
    steps: [{ stepId: 'a', price: '10', fromWeek: '2030-01-05' }],
    workers: [own(null, '2030-01-26'), own('15', '2030-01-12'), own('16', '2030-01-19')],
  });
  it.each([
    ['never before the week it was given from', '2030-01-05', '10'],
    ['from that week on', '2030-01-12', '15'],
    ['the next one', '2030-01-19', '16'],
    ['back on the price of the step', '2030-01-26', '10'],
  ])('%s', (_name, week, price) => {
    expect(priceOf({ workerId: 'w', stepId: 'a' }, week)?.toString()).toBe(price);
  });
  it("is nobody else's, and of no other step", () => {
    expect(priceOf({ workerId: 'x', stepId: 'a' }, '2030-01-12')?.toString()).toBe('10');
    expect(priceOf({ workerId: 'w', stepId: 'b' }, '2030-01-12')).toBeNull();
  });
});

describe('the account of a craftsman', () => {
  const priceOf = priceBook({
    steps: [{ stepId: 'a', price: '7.25', fromWeek: '2030-01-05' }],
    workers: [],
  });

  it('piastres are exact', () => {
    const a = accountOf(
      [made(13, '2030-01-06')],
      [took('0.10', '2030-01-06'), took('0.20', '2030-01-07')],
      priceOf,
      WEEK,
    );
    expect(text(a)).toEqual({
      pieces: 13,
      piecePay: '94.25',
      pocketMoney: '0.30',
      advances: '0.00',
      before: '0.00',
      net: '93.95',
    });
  });

  it('everything from earlier weeks is one figure', () => {
    const a = accountOf(
      [made(4, '2030-01-03'), made(10, '2030-01-11')],
      [took('50', '2030-01-04', 'ADVANCE'), took('20', '2030-01-05', 'ADVANCE')],
      priceOf,
      WEEK,
    );
    expect(text(a)).toMatchObject({
      pieces: 10,
      piecePay: '72.50',
      advances: '20.00',
      before: '-21.00',
      net: '31.50',
    });
  });

  it('a settled price wins over the one in force', () => {
    const a = accountOf([made(-2, '2030-01-03', { settledPrice: '6' })], [], priceOf, WEEK);
    expect(text(a)).toMatchObject({ pieces: 0, piecePay: '0.00', before: '-12.00', net: '-12.00' });
  });

  it('a missing price leaves only what depends on it unknown', () => {
    const week = accountOf(
      [made(1, '2030-01-06', { stepId: 'b' }), made(1, '2030-01-06')],
      [],
      priceOf,
      WEEK,
    );
    expect(text(week)).toMatchObject({ pieces: 2, piecePay: null, before: '0.00', net: null });
    expect([...week.missing]).toEqual(['b']);
    const old = accountOf(
      [made(1, '2030-01-01', { stepId: 'b' }), made(1, '2030-01-06')],
      [],
      priceOf,
      WEEK,
    );
    expect(text(old)).toMatchObject({ piecePay: '7.25', before: null, net: null });
  });
});
