import { formatDate, formatDateTime, formatMoney, formatNumber, formatQty, latin } from './format';

const NO_ARABIC_DIGITS = /^[^٠-٩۰-۹]*$/;

describe('format', () => {
  it('formats numbers with Latin digits', () => {
    const out = formatNumber(1234567.891);
    expect(out).toMatch(/1.?234.?567/);
    expect(out).toMatch(NO_ARABIC_DIGITS);
  });

  it('formats quantities, money and dates with Latin digits', () => {
    for (const out of [
      formatQty(12.5),
      formatMoney(1500),
      formatDate('2026-03-15T10:00:00Z'),
      formatDateTime('2026-03-15T10:00:00Z'),
    ]) {
      expect(out).toMatch(/\d/);
      expect(out).toMatch(NO_ARABIC_DIGITS);
    }
  });

  it('uses Cairo time', () => {
    // 22:30 UTC on 14 March is already 15 March in Cairo (UTC+2)
    expect(formatDate('2026-03-14T22:30:00Z')).toContain('15');
  });

  it('latin() converts both Arabic-Indic digit sets', () => {
    expect(latin('٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789 0123456789');
  });
});
