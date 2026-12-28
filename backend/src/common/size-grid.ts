/**
 * Finished-goods size grids (Sprint 5). No admin-configurable `SizeGrid` table yet: the two grids
 * the factory uses are fixed, keyed by the item base's category code, exactly as the spec allows
 * ("Coats use the suit grid until told otherwise"). Revisit as a real model if a third grid shows up.
 */

export const SUIT_SIZES = [
  '44',
  '46',
  '48',
  '50',
  '52',
  '54',
  '56',
  '58',
  '60',
  '62',
  '64',
] as const;
export const SHIRT_SIZES = [
  '38',
  '40',
  '42',
  '44',
  '46',
  '48',
  '50',
  '52',
  '54',
  '56',
  '58',
  '60',
  '62',
  '64',
  '66',
  '68',
] as const;

/** Category codes that use the shirt grid; every other FINISHED category falls back to suits. */
const SHIRT_CATEGORY_CODES = new Set(['SHIRT']);

export function sizeGridFor(categoryCode: string): readonly string[] {
  return SHIRT_CATEGORY_CODES.has(categoryCode) ? SHIRT_SIZES : SUIT_SIZES;
}
