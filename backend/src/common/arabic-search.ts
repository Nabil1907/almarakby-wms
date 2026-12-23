/**
 * Arabic search normalisation. Used when `searchText` is written AND on every search input, so
 * both sides always agree. The same rules are in the SQL backfill of the Sprint 2 migration.
 *   أ إ آ → ا     ة → ه     ى → ي     diacritics and tatweel removed     lower case
 * Arabic-Indic digits become Latin digits so "٣" finds "3".
 */
const DIACRITICS = /[ً-ٰٟـ]/g;
const MAP: Record<string, string> = { أ: 'ا', إ: 'ا', آ: 'ا', ة: 'ه', ى: 'ي' };

export function normalizeSearch(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(DIACRITICS, '')
    .replace(/[أإآةى]/g, (c) => MAP[c])
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** The value stored in `searchText`: the Arabic names plus the code, normalised. */
export function buildSearchText(...parts: (string | null | undefined)[]): string {
  return normalizeSearch(parts.filter(Boolean).join(' '));
}

/** Prisma `where` fragment: every word of the query must appear in `searchText`. */
export function searchWhere(q: string | undefined): { AND: { searchText: { contains: string } }[] } | undefined {
  const words = normalizeSearch(q).split(' ').filter(Boolean);
  if (words.length === 0) return undefined;
  return { AND: words.map((w) => ({ searchText: { contains: w } })) };
}

/**
 * Item search that also matches the base's own `searchText`, without copying the base's name into
 * the item (see Sprint 4 fix 0.2): each word must appear in the item's OWN searchText or in its
 * base's searchText (so a base renamed outside the sync code, e.g. directly in SQL, is still found).
 * Every entry in the returned array is AND-ed together by the caller.
 */
export function itemSearchConditions(
  q: string | undefined,
): { OR: [{ searchText: { contains: string } }, { base: { searchText: { contains: string } } }] }[] | undefined {
  const words = normalizeSearch(q).split(' ').filter(Boolean);
  if (words.length === 0) return undefined;
  return words.map((w) => ({
    OR: [{ searchText: { contains: w } }, { base: { searchText: { contains: w } } }],
  }));
}

/** Ranks an item for a search query: 0 = exact code match, 1 = the item's own text matched, 2 = base-only match. */
export function itemSearchRank(q: string, code: string, itemSearchText: string): 0 | 1 | 2 {
  const query = normalizeSearch(q);
  if (normalizeSearch(code) === query) return 0;
  if (itemSearchText.includes(query)) return 1;
  return 2;
}
