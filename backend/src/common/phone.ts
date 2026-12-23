const AR_DIGITS = /[٠-٩]/g;

/**
 * Digits only; Egyptian mobiles end up as `01XXXXXXXXX` (a +20 / 0020 prefix is dropped).
 * Returns null when the number is not plausible.
 */
export function normalizePhone(input: string): string | null {
  let d = input.replace(AR_DIGITS, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/\D/g, '');
  if (d.startsWith('0020')) d = d.slice(4);
  else if (d.startsWith('20') && d.length === 12) d = d.slice(2);
  if (/^1[0125]\d{8}$/.test(d)) d = `0${d}`;
  if (/^01[0125]\d{8}$/.test(d)) return d;
  // Landlines and foreign numbers: keep digits if the length is plausible.
  return d.length >= 7 && d.length <= 15 ? d : null;
}
