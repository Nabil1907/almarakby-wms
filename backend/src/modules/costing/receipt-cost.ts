import Decimal from 'decimal.js';

export interface CostLine {
  itemId: string;
  /** In the invoice currency, for one purchase unit. */
  price: Decimal;
  /** Stock units in one purchase unit. */
  factor: Decimal;
  /** Received, in stock units. */
  qty: Decimal;
}
export type SpreadMethod = 'BY_VALUE' | 'BY_QTY';

export interface ItemCost {
  itemId: string;
  /** Its share of shipping and customs, for one stock unit. */
  landedPerUnit: Decimal;
  /** Goods, shipping and customs for one stock unit: what the stock is valued at. */
  unitCost: Decimal;
}

/**
 * What one stock unit cost in EGP: its price at the receipt's rate, and its share of shipping and customs.
 * The share follows the value of the goods, or their quantity when all are counted in the same unit.
 * A unit cost has two decimals, so the shares add up to the total within a piaster a unit.
 */
export function receiptCosts(
  lines: CostLine[],
  rate: Decimal,
  landed: { total: Decimal; method: SpreadMethod } | null,
): ItemCost[] {
  const goods = lines.map((l) => l.price.mul(rate).div(l.factor));
  const weight = lines.map((l, i) => (landed?.method === 'BY_QTY' ? l.qty : goods[i].mul(l.qty)));
  const all = weight.reduce((a, b) => a.plus(b), new Decimal(0));
  return lines.map((l, i) => {
    const share =
      landed && all.gt(0) && l.qty.gt(0)
        ? landed.total.mul(weight[i]).div(all).div(l.qty)
        : new Decimal(0);
    return {
      itemId: l.itemId,
      landedPerUnit: share.toDecimalPlaces(2),
      unitCost: goods[i].plus(share).toDecimalPlaces(2),
    };
  });
}
