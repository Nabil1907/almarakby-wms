export interface PrintUnit {
  code: string;
  nameAr: string;
  nameEn: string | null;
}

/** What the headings and the total row of a fabric table say. Absent when every line is in metres:
 *  the templates then print exactly the approved wording. */
export interface PrintUnits {
  /** The one unit all lines share; absent when units are mixed (each line then shows its own). */
  ar?: string;
  en?: string;
  /** One total per unit: metres, yards and pieces are never added together. */
  totals: { qty: number; unit?: string }[];
}

/** Adds the units to a table's lines. A line without a unit is in metres. */
export function withUnits<T extends { unit?: PrintUnit }>(
  lines: T[],
  qtyOf: (line: T) => number,
): { lines: (T & { unitLabel?: string })[]; units?: PrintUnits } {
  const byUnit = new Map<string, { unit?: PrintUnit; qty: number }>();
  for (const l of lines) {
    const code = l.unit?.code ?? 'M';
    const sum = byUnit.get(code) ?? { unit: l.unit, qty: 0 };
    sum.qty += qtyOf(l);
    byUnit.set(code, sum);
  }
  if ([...byUnit.keys()].every((code) => code === 'M')) return { lines };
  const nameOf = (u?: PrintUnit) => u?.nameAr ?? 'متر';
  if (byUnit.size === 1) {
    const [{ unit, qty }] = byUnit.values();
    return {
      lines,
      units: { ar: nameOf(unit), en: unit?.nameEn ?? unit?.code, totals: [{ qty }] },
    };
  }
  return {
    lines: lines.map((l) => ({ ...l, unitLabel: nameOf(l.unit) })),
    units: { totals: [...byUnit.values()].map((t) => ({ qty: t.qty, unit: nameOf(t.unit) })) },
  };
}
