import { buildSearchText, normalizeSearch, searchWhere } from './arabic-search';

describe('normalizeSearch', () => {
  it.each([
    ['صوف تركى', 'صوف تركي'],
    ['أحمد إبراهيم آمن', 'احمد ابراهيم امن'],
    ['مدرسة', 'مدرسه'],
    ['مُحَمَّد', 'محمد'],
    ['كــتــان', 'كتان'],
    ['  TW-01   Wool ', 'tw-01 wool'],
    ['رف ٣', 'رف 3'],
    ['', ''],
  ])('%s → %s', (input, out) => expect(normalizeSearch(input)).toBe(out));

  it('null and undefined are empty', () => {
    expect(normalizeSearch(null)).toBe('');
    expect(normalizeSearch(undefined)).toBe('');
  });
});

describe('search matching', () => {
  const stored = buildSearchText('صوف تركي', 'TW');
  const matches = (q: string) =>
    (searchWhere(q)?.AND ?? []).every((c) => stored.includes(c.searchText.contains));

  it('finds "صوف تركي" from "صوف تركى" and from "صوف"', () => {
    expect(matches('صوف تركى')).toBe(true);
    expect(matches('صوف')).toBe(true);
    expect(matches('tw')).toBe(true);
    expect(matches('كتان')).toBe(false);
  });

  it('an empty query adds no filter', () => expect(searchWhere('  ')).toBeUndefined());
});
