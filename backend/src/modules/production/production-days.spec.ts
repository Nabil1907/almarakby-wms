import { workingDaysSince } from './production-days';

// 2030-01-03 is a Thursday, 2030-01-04 a Friday. Cairo is two hours ahead of UTC in winter.
const at = (s: string) => new Date(`${s}:00+02:00`);

describe('rule 9: working days in a stage', () => {
  it.each([
    ['the same day', '2030-01-02T09:00', '2030-01-02T23:59', 0],
    ['the next day, one minute after midnight', '2030-01-02T23:59', '2030-01-03T00:01', 1],
    ['Friday does not count', '2030-01-03T09:00', '2030-01-04T20:00', 0],
    ['Thursday to Saturday is one day', '2030-01-03T09:00', '2030-01-05T08:00', 1],
    ['arrived on a Friday', '2030-01-04T09:00', '2030-01-05T09:00', 1],
    ['two weeks have two Fridays', '2030-01-01T09:00', '2030-01-15T09:00', 12],
  ])('%s', (_name, from, to, days) => {
    expect(workingDaysSince(at(from), at(to))).toBe(days);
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
