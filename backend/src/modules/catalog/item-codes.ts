/** `TW` + 7 → `TW-07`; the 100th variant is `TW-100` (2 digits, 3 after 99). */
export const formatVariantCode = (baseCode: string, n: number) =>
  `${baseCode}-${String(n).padStart(2, '0')}`;

/** The highest NN among a base's variant codes, 0 when none. To add a variant, lock the base first. */
export function maxVariantNumber(baseCode: string, itemCodes: string[]): number {
  const re = new RegExp(`^${baseCode}-(\\d+)$`);
  return itemCodes.reduce((max, code) => Math.max(max, Number(re.exec(code)?.[1] ?? 0)), 0);
}
