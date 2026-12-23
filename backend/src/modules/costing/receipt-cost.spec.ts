import Decimal from 'decimal.js';
import { receiptCosts } from './receipt-cost';

const line = (itemId: string, price: number, factor: number, qty: number) => ({
  itemId,
  price: new Decimal(price),
  factor: new Decimal(factor),
  qty: new Decimal(qty),
});
const costs = (...args: Parameters<typeof receiptCosts>) =>
  receiptCosts(...args).map((c) => c.unitCost.toFixed(2));
const one = new Decimal(1);

describe('receiptCosts', () => {
  it('turns a price in another currency into EGP for one stock unit', () => {
    // 10 USD a gross at 48.5 is 485 EGP for 144 buttons.
    expect(costs([line('a', 10, 144, 288)], new Decimal('48.5'), null)).toEqual(['3.37']);
  });

  it('spreads shipping and customs by value: the dearer goods carry more', () => {
    const lines = [line('a', 100, 1, 10), line('b', 300, 1, 10)];
    const landed = { total: new Decimal(400), method: 'BY_VALUE' as const };
    expect(costs(lines, one, landed)).toEqual(['110.00', '330.00']);
  });

  it('spreads them by quantity: every metre carries the same', () => {
    const lines = [line('a', 100, 1, 10), line('b', 300, 1, 30)];
    const landed = { total: new Decimal(400), method: 'BY_QTY' as const };
    expect(costs(lines, one, landed)).toEqual(['110.00', '310.00']);
  });

  it('an item that never arrived carries nothing and breaks nothing', () => {
    const lines = [line('a', 100, 1, 10), line('b', 300, 1, 0)];
    const landed = { total: new Decimal(50), method: 'BY_VALUE' as const };
    expect(costs(lines, one, landed)).toEqual(['105.00', '300.00']);
  });
});
