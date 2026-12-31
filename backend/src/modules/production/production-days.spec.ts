import {
  addDays,
  isDayOff,
  thursdayOf,
  weekNow,
  weekOf,
  workingDaysSince,
} from './production-days';

// 2030-01-03 is a Thursday, 2030-01-04 a Friday. Cairo is two hours ahead of UTC in winter.
const at = (s: string) => new Date(`${s}:00+02:00`);

describe('rule 9: working days in a stage', () => {
  it.each([
    ['the same day', '2030-01-02T09:00', '2030-01-02T23:59', 0],
    ['the next day, one minute after midnight', '2030-01-02T23:59', '2030-01-03T00:01', 1],
    ['Friday does not count', '2030-01-03T09:00', '2030-01-04T20:00', 0],
    ['Thursday to Saturday is one day', '2030-01-03T09:00', '2030-01-05T08:00', 1],
    ['arrived on a Friday', '2030-01-04T09:00', '2030-01-05T09:00', 1],
    ['Sunday does not count', '2030-01-05T09:00', '2030-01-06T20:00', 0],
    ['Saturday to Monday is one day', '2030-01-05T09:00', '2030-01-07T08:00', 1],
    ['Thursday to Monday: only Saturday and Monday', '2030-01-03T09:00', '2030-01-07T09:00', 2],
    ['two weeks have two Fridays and two Sundays', '2030-01-01T09:00', '2030-01-15T09:00', 10],
  ])('%s', (_name, from, to, days) => {
    expect(workingDaysSince(at(from), at(to))).toBe(days);
  });

  it('Sunday and Friday are the days off', () => {
    const off = Array.from({ length: 7 }, (_, i) => addDays('2030-01-05', i)).filter((d) =>
      isDayOff(at(`${d}T12:00`)),
    );
    expect(off).toEqual(['2030-01-06', '2030-01-11']);
  });

  it('counts Cairo days, not UTC days', () => {
    // 22:30 UTC on Wednesday is already Thursday in Cairo.
    expect(workingDaysSince(new Date('2030-01-02T22:30:00Z'), at('2030-01-03T12:00'))).toBe(0);
    // Summer time: Cairo is three hours ahead.
    expect(
      workingDaysSince(new Date('2030-07-01T20:30:00Z'), new Date('2030-07-01T21:30:00Z')),
    ).toBe(1);
  });
});

describe('rule 16: the week of the sheet', () => {
  it.each([
    ['Saturday opens it', '2030-01-05', '2030-01-05', '2030-01-11'],
    ['Thursday', '2030-01-10', '2030-01-05', '2030-01-11'],
    ['Friday is in the week that is ending', '2030-01-11', '2030-01-05', '2030-01-11'],
    ['the next Saturday is a new week', '2030-01-12', '2030-01-12', '2030-01-18'],
    ['over the new year', '2030-01-01', '2029-12-29', '2030-01-04'],
  ])('%s', (_name, date, from, to) => {
    expect(weekOf(date)).toEqual({ from, to });
  });

  it('is written until Thursday on the sheet', () => {
    expect(thursdayOf(weekOf('2030-01-12'))).toBe('2030-01-17');
  });

  it('changes at midnight in Cairo', () => {
    jest.useFakeTimers();
    try {
      // 21:59 and 22:00 UTC on Friday: a minute before and at midnight in Cairo.
      jest.setSystemTime(new Date('2030-01-11T21:59:59Z'));
      expect(weekNow().from).toBe('2030-01-05');
      jest.setSystemTime(new Date('2030-01-11T22:00:00Z'));
      expect(weekNow().from).toBe('2030-01-12');
    } finally {
      jest.useRealTimers();
    }
  });
});
