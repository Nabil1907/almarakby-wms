import Decimal from 'decimal.js';
import { badRequest } from './errors';

const D = (v: Decimal.Value) => new Decimal(v);

export interface RollLengthInput {
  actualLength?: string | null;
  weightKg?: string | null;
}

export interface ResolvedRollLength {
  actualLength: string;
  weightKg: string | null;
  fromWeight: boolean;
}

/**
 * Roll lines (receipts, opening balances — Sprint 5, 0b.6) accept a measured length OR a weight
 * in kg. With a weight, the length is `weightKg * design.metersPerKg`; without the design's
 * factor set, a weighed roll is refused rather than silently skipping the conversion.
 */
export function resolveRollLength(row: RollLengthInput, metersPerKg: Decimal.Value | null | undefined): ResolvedRollLength {
  if (row.weightKg) {
    if (metersPerKg == null)
      throw badRequest(
        'NO_METERS_PER_KG',
        'لا يوجد معامل تحويل (متر لكل كجم) لتصميم هذا الصنف، لا يمكن الاستلام بالوزن',
        undefined,
        "This item's design has no meters-per-kg factor set, so it can't be received by weight",
      );
    return { actualLength: D(row.weightKg).mul(D(metersPerKg)).toFixed(3), weightKg: D(row.weightKg).toFixed(3), fromWeight: true };
  }
  if (!row.actualLength)
    throw badRequest('MISSING_LENGTH_OR_WEIGHT', 'أدخل الطول المقاس أو الوزن', undefined, 'Enter the measured length or the weight');
  return { actualLength: row.actualLength, weightKg: null, fromWeight: false };
}
