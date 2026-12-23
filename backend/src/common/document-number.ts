import { DOCUMENT_TYPE_LETTER, type DocumentType } from './enums';

/** Builds the display number, e.g. `F1-R-26/4`. It is never stored. */
export function formatDocumentNumber(args: {
  factoryCode: string;
  type: keyof typeof DocumentType;
  year: number;
  number: number;
}): string {
  const yy = String(args.year % 100).padStart(2, '0');
  return `${args.factoryCode}-${DOCUMENT_TYPE_LETTER[args.type]}-${yy}/${args.number}`;
}

/** `formatDocNo('F1', 'RECEIPT', 2026, 4)` → `F1-R-26/4`. */
export function formatDocNo(
  factoryCode: string,
  type: keyof typeof DocumentType,
  year: number,
  number: number,
): string {
  return formatDocumentNumber({ factoryCode, type, year, number });
}

/** A series' display number: the factory's prefix + its number, e.g. `S8` (Warraq) or `569` (Shubra). */
export function formatSeriesNo(seriesPrefix: string, no: number): string {
  return `${seriesPrefix}${no}`;
}
