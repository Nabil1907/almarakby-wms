import Decimal from 'decimal.js';

/** The length on a fabric paper: what was typed, or the whole roll while the paper still waits for approval. */
export const rollLength = (r: {
  actualLength: Decimal.Value | null;
  roll: { remainingLength: Decimal.Value } | null;
}) => new Decimal(r.actualLength ?? r.roll?.remainingLength ?? 0);
