import { formatGlobalDocNo } from './global-numbering.service';

describe('formatGlobalDocNo', () => {
  it('builds {letter}-{yy}/{number} for an order', () => {
    expect(formatGlobalDocNo('O', 2026, 14)).toBe('O-26/14');
  });

  it('builds {letter}-{yy}/{number} for an invoice', () => {
    expect(formatGlobalDocNo('I', 2026, 7)).toBe('I-26/7');
  });

  it('pads the two-digit year', () => {
    expect(formatGlobalDocNo('O', 2005, 1)).toBe('O-05/1');
  });
});
