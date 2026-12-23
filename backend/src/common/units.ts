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
export function toStockUnits(
  base: UnitConversion,
  qtyInPurchaseUnits: Decimal.Value | { toString(): string },
): Decimal {
  return toDecimal(qtyInPurchaseUnits).mul(factorOf(base));
}

/** 72 spools ÷ 24 = 3 cartons. */
export function toPurchaseUnits(
  base: UnitConversion,
  qtyInStockUnits: Decimal.Value | { toString(): string },
): Decimal {
  return toDecimal(qtyInStockUnits).div(factorOf(base));
}

/** Metres in one of each length unit (the international yard is exactly 0.9144 m). */
const METRES: Record<string, string> = { M: '1', YD: '0.9144' };

/** How many `to` units one `from` unit makes; null when the two cannot be converted. */
export function unitFactor(from: string, to: string): Decimal | null {
  if (from === to) return new Decimal(1);
  if (!METRES[from] || !METRES[to]) return null;
  return new Decimal(METRES[from]).div(METRES[to]);
}
