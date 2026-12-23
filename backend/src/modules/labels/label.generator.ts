/** Everything one roll label shows. Both languages are always given; the layout decides what fits. */
export interface LabelData {
  rollCode: string;
  itemCode: string;
  nameAr: string;
  nameEn: string;
  colorHex: string | null;
  lot: string | null;
  /** Remaining length as a plain decimal string, e.g. "52.300". */
  length: string;
  /** The item's stock unit code, e.g. "M". */
  unit: string;
}

export interface LabelSize {
  widthMm: number;
  heightMm: number;
}

/**
 * A label output format. The PDF one is the default; a ZPL implementation for Zebra printers can be added
 * as another class with this interface without touching the callers (LabelsService picks the generator).
 */
export interface LabelGenerator {
  readonly contentType: string;
  readonly extension: string;
  generate(labels: LabelData[], size: LabelSize): Promise<Buffer>;
}

export const LABEL_GENERATOR = Symbol('LABEL_GENERATOR');
