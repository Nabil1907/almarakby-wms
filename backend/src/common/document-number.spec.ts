import { formatDocumentNumber, formatSeriesNo } from './document-number';

describe('formatDocumentNumber', () => {
  it('builds {factory}-{letter}-{yy}/{number}', () => {
    expect(
      formatDocumentNumber({ factoryCode: 'F1', type: 'RECEIPT', year: 2026, number: 4 }),
    ).toBe('F1-R-26/4');
  });
});

describe('formatSeriesNo', () => {
  it('prefixes the series number for a factory with a prefix (Warraq: "S" + no)', () => {
    expect(formatSeriesNo('S', 8)).toBe('S8');
  });

  it('leaves the series number bare for a factory with no prefix (Shubra)', () => {
    expect(formatSeriesNo('', 569)).toBe('569');
  });
});
