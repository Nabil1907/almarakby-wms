/**
 * Fabric item codes (Sprint 5, 0b.3). Built from parts, never parsed back from the string:
 *
 *   Customer fabric:            C + design(3) + color(3) + customer(2)   e.g. C00200302
 *   Company fabric, Egyptian:   design(3) + color(3) + E                 e.g. 002003E
 *   Company fabric, Turkish:    design(3) + color(3) + T                 e.g. 002003T
 *   Company fabric, Chinese:    design(3) + color(3) + C                 e.g. 002003C
 *
 * Widths grow (never shrink) when a part's number needs more digits, so an existing code is
 * never re-derived from a shorter width; only `buildFabricCode` on fresh parts can grow it.
 */

export type FabricCodeParts =
  | { kind: 'CUSTOMER'; designSerial: number; colorCode: number; customerCode: number }
  | { kind: 'COMPANY'; designSerial: number; colorCode: number; origin: 'EGYPTIAN' | 'TURKISH' | 'CHINESE' };

const ORIGIN_SUFFIX: Record<'EGYPTIAN' | 'TURKISH' | 'CHINESE', string> = { EGYPTIAN: 'E', TURKISH: 'T', CHINESE: 'C' };

const MIN_WIDTH = { design: 3, color: 3, customer: 2 } as const;

/** Zero-pads `n` to at least `minWidth` digits, growing past it (never truncating) if `n` needs more. */
function pad(n: number, minWidth: number): string {
  const s = String(n);
  return s.length >= minWidth ? s : s.padStart(minWidth, '0');
}

/** Builds a fabric item code from its parts. Growth in any part's digit count never changes an
 *  already-saved code: each code is stored as a literal string, this function is only used to
 *  mint a NEW code for NEW parts. */
export function buildFabricCode(parts: FabricCodeParts): string {
  const design = pad(parts.designSerial, MIN_WIDTH.design);
  const color = pad(parts.colorCode, MIN_WIDTH.color);
  if (parts.kind === 'CUSTOMER') {
    const customer = pad(parts.customerCode, MIN_WIDTH.customer);
    return `C${design}${color}${customer}`;
  }
  return `${design}${color}${ORIGIN_SUFFIX[parts.origin]}`;
}

const ORIGIN_AR: Record<'EGYPTIAN' | 'TURKISH' | 'CHINESE' | 'UNKNOWN', string> = {
  EGYPTIAN: 'مصري',
  TURKISH: 'تركي',
  CHINESE: 'صيني',
  UNKNOWN: 'غير معروف',
};

/** The "عميل: X" / "مصنع: Y" owner label shown next to a fabric code everywhere it's printed or
 *  displayed (Sprint 6 — never leave it ambiguous which `C…`/company code means what). */
export function fabricOwnerLabel(item: { customerId: string | null; customer?: { nameAr: string } | null; fabricOrigin: 'EGYPTIAN' | 'TURKISH' | 'CHINESE' | 'UNKNOWN' | null }): string | undefined {
  if (item.customerId) return `عميل: ${item.customer?.nameAr ?? ''}`;
  if (item.fabricOrigin) return `مصنع: ${ORIGIN_AR[item.fabricOrigin]}`;
  return undefined;
}

export interface LegacyFabricCode {
  designSerial: number;
  colorCode: number;
  customerCode: number;
}

/** One-time split of the 230 legacy codes (all `C` + design(3) + color(3) + customer(2)) into
 *  parts, for the import that seeds the Design/Color/Customer rows behind them. Not used for any
 *  code minted after that import: new codes are built by `buildFabricCode`, never parsed. */
export function splitLegacyCustomerCode(code: string): LegacyFabricCode | null {
  const m = /^C(\d{3})(\d{3})(\d{2})$/.exec(code);
  if (!m) return null;
  return { designSerial: Number(m[1]), colorCode: Number(m[2]), customerCode: Number(m[3]) };
}
