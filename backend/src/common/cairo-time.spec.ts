import { cairoDate, cairoDateTime } from './cairo-time';

it('prints Cairo time, summer and winter, and the Cairo day around midnight', () => {
  expect(cairoDateTime(new Date('2026-12-23T13:10:00Z'))).toBe('2026-12-23 15:10');
  expect(cairoDateTime(new Date('2026-07-01T13:10:00Z'))).toBe('2026-07-01 16:10');
  expect(cairoDate(new Date('2026-12-22T22:30:00Z'))).toBe('2026-12-23');
});
