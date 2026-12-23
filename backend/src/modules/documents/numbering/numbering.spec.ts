import { formatDocNo } from '../../../common/document-number';
import { cairoYear } from './numbering.service';

describe('cairoYear', () => {
  it('31 Dec 23:30 Cairo time is still that year', () => {
    // Cairo is UTC+2 in winter: 23:30 Cairo = 21:30 UTC.
    expect(cairoYear(new Date('2026-12-31T21:30:00Z'))).toBe(2026);
  });
  it('1 Jan 00:10 Cairo time is the next year, even though UTC is still the old one', () => {
    expect(cairoYear(new Date('2026-12-31T22:10:00Z'))).toBe(2027);
  });
});

describe('formatDocNo', () => {
  it.each([
    ['F1', 'RECEIPT', 2026, 4, 'F1-R-26/4'],
    ['F2', 'OUTWORK', 2026, 1, 'F2-W-26/1'],
    ['F1', 'OPENING_BALANCE', 2027, 12, 'F1-O-27/12'],
    ['F1', 'CUSTOMER_RETURN', 2026, 3, 'F1-CR-26/3'],
  ] as const)('%s %s', (f, t, y, n, out) => expect(formatDocNo(f, t, y, n)).toBe(out));
});
