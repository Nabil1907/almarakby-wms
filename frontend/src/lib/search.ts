/** Same normalisation as the server (backend common/arabic-search.ts): so typing "تركى" finds "تركي". */
const DIACRITICS = /[ً-ٰٟـ]/g;

export function normalizeSearch(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(DIACRITICS, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
