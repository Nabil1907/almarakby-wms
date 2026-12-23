import Decimal from 'decimal.js';
import { badRequest } from './errors';

const D = (v: Decimal.Value) => new Decimal(v);

export interface RollLengthInput {
  actualLength?: string | null;
  weightKg?: string | null;
}

export interface ResolvedRollLength {
  /** Null while it is pending: weighed, and the design has no metres per kilo yet. */
  actualLength: string | null;
  weightKg: string | null;
}

/** The length of a weighed roll, once its design says how many metres a kilo is. */
export const lengthOfWeight = (weightKg: Decimal.Value, metersPerKg: Decimal.Value): string =>
  D(weightKg).mul(D(metersPerKg)).toFixed(3);

/**
 * Roll lines (receipts, opening balances) accept a measured length OR a weight in kg. With a weight, the length is
 * `weightKg * design.metersPerKg`; without that factor the roll keeps its weight and its length stays pending.
 */
export function resolveRollLength(
  row: RollLengthInput,
  metersPerKg: Decimal.Value | null | undefined,
): ResolvedRollLength {
  if (row.weightKg)
    return {
      actualLength: metersPerKg == null ? null : lengthOfWeight(row.weightKg, metersPerKg),
      weightKg: D(row.weightKg).toFixed(3),
    };
  if (!row.actualLength)
    throw badRequest(
      'MISSING_LENGTH_OR_WEIGHT',
      'أدخل الطول المقاس أو الوزن',
      undefined,
      'Enter the measured length or the weight',
    );
  return { actualLength: row.actualLength, weightKg: null };
}
