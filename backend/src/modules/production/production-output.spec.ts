import { nextStep, reachOf, takeFrom, type StageFlow } from './production-output';

const flow = (size: string, stageNo: number, over: Partial<StageFlow>): StageFlow => ({
  seriesId: 's',
  itemId: 'm',
  sizeItemId: `z${size}`,
  size,
  part: 'JACKET',
  stageNo,
  here: 0,
  wasted: 0,
  stored: 0,
  ...over,
});
const steps = ['a', 'b', 'c'].map((id) => ({ id, nameAr: id, nameEn: id }));

describe('rules 11 and 12: what reached a stage', () => {
  it('counts the pieces here, further on, in the store, and ruined here or further on', () => {
    const flows = [
      flow('50', 3, { here: 100, wasted: 50 }),
      flow('50', 4, { here: 5, wasted: 2 }),
      flow('50', 5, { here: 3, wasted: 1 }),
      flow('50', 7, { here: 4, stored: 6 }),
    ];
    expect(reachOf(flows, 4)).toEqual([
      { sizeItemId: 'z50', size: '50', reached: 21, required: 19 },
    ]);
    expect(reachOf(flows, 5)).toEqual([
      { sizeItemId: 'z50', size: '50', reached: 14, required: 13 },
    ]);
  });

  it('lists the sizes in order, also the ones that did not come yet', () => {
    expect(reachOf([flow('50', 4, { here: 1 }), flow('48', 2, { here: 9 })], 4)).toEqual([
      { sizeItemId: 'z48', size: '48', reached: 0, required: 0 },
      { sizeItemId: 'z50', size: '50', reached: 1, required: 1 },
    ]);
  });
});

describe('rule 17: the step a card is on', () => {
  const reach = reachOf([flow('48', 4, { here: 2 }), flow('50', 4, { here: 5 })], 4);
  const made = (m: Record<string, number>) => (step: string, size: string) =>
    m[`${step}${size}`] ?? 0;

  it('is the first one that some size did not finish', () => {
    expect(nextStep(steps, reach, made({ az48: 2, az50: 5, bz48: 2, bz50: 4 }))).toEqual({
      no: 2,
      of: 3,
      nameAr: 'b',
      nameEn: 'b',
      open: 2,
    });
  });
  it('is the first step when nothing is recorded, and nothing when all is done', () => {
    expect(nextStep(steps, reach, made({}))).toMatchObject({ no: 1, of: 3, open: 3 });
    expect(nextStep(steps.slice(0, 1), reach, made({ az48: 2, az50: 5 }))).toBeNull();
    expect(nextStep([], reach, made({}))).toBeNull();
  });
});

describe('whose pieces go when a number is lowered', () => {
  const a = { id: 'a', name: 'a', qty: 5 };
  const b = { id: 'b', name: 'b', qty: 4 };
  const of = (...args: Parameters<typeof takeFrom>) => {
    const take = takeFrom(...args);
    return take && Object.fromEntries(take);
  };
  it('is clear with one craftsman, or when nothing stays', () => {
    expect(of([a], 2)).toEqual({ a: 2 });
    expect(of([a, b], 9)).toEqual({ a: 5, b: 4 });
  });
  it('has to be chosen when several have pieces', () => {
    expect(of([a, b], 3)).toBeNull();
    expect(of([a, b], 3, [{ workerId: 'a', qty: 3 }])).toEqual({ a: 3 });
    expect(
      of([a, b], 6, [
        { workerId: 'a', qty: 2 },
        { workerId: 'b', qty: 4 },
      ]),
    ).toEqual({ a: 2, b: 4 });
  });
  it('refuses a choice that does not fit', () => {
    expect(of([a, b], 5, [{ workerId: 'b', qty: 5 }])).toBeNull();
    expect(of([a, b], 3, [{ workerId: 'a', qty: 2 }])).toBeNull();
    expect(of([a, b], 3, [{ workerId: 'c', qty: 3 }])).toBeNull();
    expect(of([a], 3, [{ workerId: 'b', qty: 3 }])).toBeNull();
  });
});
