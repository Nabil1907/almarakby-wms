import { toPurchaseUnits, toStockUnits } from './units';

describe('unit conversion', () => {
  it('20 gross of buttons with factor 144 is 2,880 pieces', () => {
    expect(toStockUnits({ purchaseFactor: '144' }, 20).toString()).toBe('2880');
  });
  it('3 cartons of thread with factor 24 is 72 spools', () => {
    expect(toStockUnits({ purchaseFactor: 24 }, 3).toString()).toBe('72');
  });
  it('72 spools back to cartons', () => {
    expect(toPurchaseUnits({ purchaseFactor: '24' }, 72).toString()).toBe('3');
  });
  it('is exact where JS floats are not (0.1 + 0.2 style)', () => {
    expect(toStockUnits({ purchaseFactor: '0.3' }, '0.1').toString()).toBe('0.03');
    expect(toPurchaseUnits({ purchaseFactor: '0.1' }, '0.3').toString()).toBe('3');
    expect(toStockUnits({ purchaseFactor: '1' }, '0.30000000000000004').toString()).toBe('0.30000000000000004');
  });
  it('accepts Prisma-like decimals', () => {
    expect(toStockUnits({ purchaseFactor: { toString: () => '144.000' } }, '1.5').toString()).toBe('216');
  });
  it('rejects a non-positive factor', () => {
    expect(() => toStockUnits({ purchaseFactor: 0 }, 1)).toThrow(RangeError);
  });
});
