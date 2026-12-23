/**
 * The factory's codes for customer-owned fabric follow `C` + 3-digit design index + 3-digit color
 * index + 2-digit customer code, e.g. `C00200302` → design index 002, color 03, customer 02.
 * The design index is internal to the factory's old spreadsheet (several designs can reuse one
 * index over time) and is not reconstructable from the code alone, so this only extracts the color
 * and customer, which are unambiguous. See docs/brand and backend/prisma/seed/data/factory-seed-data.json.
 */
const PATTERN = /^C(\d{3})(\d{3})(\d{2})$/;

export interface ParsedCustomerMaterialCode {
  /** The 3-digit design index segment, as written in the code (opaque, not a design number). */
  designIndex: string;
  /** 3-digit color code (001-024, Sprint 5, 0b.2), matching `Color.code`. */
  colorCode: string;
  /** 2-digit customer code, matching `Customer.code`. */
  customerCode: string;
}

/** Returns null when `code` doesn't match the `C` + 3 + 3 + 2 pattern. */
export function parseCustomerMaterialCode(code: string): ParsedCustomerMaterialCode | null {
  const m = PATTERN.exec(code.trim().toUpperCase());
  if (!m) return null;
  return {
    designIndex: m[1],
    colorCode: m[2],
    customerCode: m[3],
  };
}
