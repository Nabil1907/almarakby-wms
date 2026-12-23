import { parseCustomerMaterialCode } from './customer-material-code';

describe('parseCustomerMaterialCode', () => {
  it('extracts color and customer from a matching code', () => {
    expect(parseCustomerMaterialCode('C00200302')).toEqual({ designIndex: '002', colorCode: '003', customerCode: '02' });
  });

  it('keeps the color segment as its stored 3-digit code (Sprint 5, 0b.2)', () => {
    // design 005, color 006, customer 02
    expect(parseCustomerMaterialCode('C00500602')).toEqual({ designIndex: '005', colorCode: '006', customerCode: '02' });
  });

  it('is case-insensitive and trims whitespace', () => {
    expect(parseCustomerMaterialCode(' c00200302 ')).toEqual({ designIndex: '002', colorCode: '003', customerCode: '02' });
  });

  it('returns null for a code that does not match the pattern', () => {
    expect(parseCustomerMaterialCode('TW-01')).toBeNull();
    expect(parseCustomerMaterialCode('BITANA-0105')).toBeNull();
    expect(parseCustomerMaterialCode('C0020030')).toBeNull();
    expect(parseCustomerMaterialCode('C002003021')).toBeNull();
  });
});
