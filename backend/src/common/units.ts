import Decimal from 'decimal.js';

/** Just what the conversion needs from an item base (Prisma's Decimal and strings both work). */
export interface UnitConversion {
  purchaseFactor: Decimal.Value | { toString(): string };
}

const factorOf = (base: UnitConversion): Decimal => {
  const f = new Decimal(base.purchaseFactor.toString());
  if (!f.isFinite() || f.lte(0)) throw new RangeError('purchaseFactor must be a positive number');
  return f;
};

const toDecimal = (v: Decimal.Value | { toString(): string }): Decimal => new Decimal(v.toString());

/** 20 gross × 144 = 2,880 pieces. Never uses JS floats. */
export function toStockUnits(base: UnitConversion, qtyInPurchaseUnits: Decimal.Value | { toString(): string }): Decimal {
  return toDecimal(qtyInPurchaseUnits).mul(factorOf(base));
}

/** 72 spools ÷ 24 = 3 cartons. */
export function toPurchaseUnits(base: UnitConversion, qtyInStockUnits: Decimal.Value | { toString(): string }): Decimal {
  return toDecimal(qtyInStockUnits).div(factorOf(base));
}
