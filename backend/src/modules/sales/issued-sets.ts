/** What a finished goods issue added to each line of its order: sets, or pieces for a line counted in pieces. */
export type OrderLineDeltas = Record<string, { unit: string; sets?: number; pieces?: number }>;

/** An issue keeps these in the supplier-delivery field, which it has no other use for. */
export const deltasOf = (issue: { supplierDeliveryNo: string | null }): OrderLineDeltas =>
  issue.supplierDeliveryNo ? (JSON.parse(issue.supplierDeliveryNo) as OrderLineDeltas) : {};

/** The sets handed over on this issue alone; lines counted in pieces add nothing. */
export const issuedSets = (deltas: OrderLineDeltas): number =>
  Object.values(deltas).reduce((s, d) => s + (d.unit === 'SETS' ? (d.sets ?? 0) : 0), 0);
