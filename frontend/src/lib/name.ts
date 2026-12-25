import { useLang, type Lang } from './lang';

/** A record that carries its name in both languages, in any of the API's shapes. */
export interface Named {
  nameAr?: string | null;
  nameEn?: string | null;
  fullNameAr?: string | null;
  fullNameEn?: string | null;
  variantNameAr?: string | null;
  variantNameEn?: string | null;
  /** Enum / module labels from /meta/* */
  labelAr?: string | null;
  labelEn?: string | null;
}

/** The name in `lang`, falling back to the other language when it is empty (the server never picks one). */
export function pickName(record: Named | null | undefined, lang: Lang): string {
  if (!record) return '';
  const ar = record.nameAr ?? record.fullNameAr ?? record.variantNameAr ?? record.labelAr ?? '';
  const en = record.nameEn ?? record.fullNameEn ?? record.variantNameEn ?? record.labelEn ?? '';
  const [first, second] = lang === 'en' ? [en, ar] : [ar, en];
  return (first && first.trim()) || (second && second.trim()) || '';
}

/** `name(record)` gives the record's name in the UI language. The only way a component reads a name. */
export function useName(): (record: Named | null | undefined) => string {
  const lang = useLang();
  return (record) => pickName(record, lang);
}

/** Item display name: base name plus variant name, both in the UI language. */
export function pickItemName(
  item: { base: Named; variantNameAr?: string | null; variantNameEn?: string | null },
  lang: Lang,
): string {
  return `${pickName(item.base, lang)} ${pickName(item, lang)}`.trim();
}
export function useItemName(): (item: {
  base: Named;
  variantNameAr?: string | null;
  variantNameEn?: string | null;
}) => string {
  const lang = useLang();
  return (item) => pickItemName(item, lang);
}

/** The two name fields of a form. Forms keep this pair in state and send it with `nameBody`. */
export interface NamePair {
  nameAr: string;
  nameEn: string;
}
export type NameKind = 'name' | 'fullName' | 'variantName';

export const initNames = (r?: Named | null): NamePair => ({
  nameAr: r?.nameAr ?? r?.fullNameAr ?? r?.variantNameAr ?? '',
  nameEn: r?.nameEn ?? r?.fullNameEn ?? r?.variantNameEn ?? '',
});

/** Trim and collapse repeated spaces (the server does the same). */
export const cleanName = (s: string) => s.trim().replace(/\s+/g, ' ');

const ARABIC_LETTER = /[ء-يٱ-ۓ]/;
const ENGLISH_NAME = /^[A-Za-z0-9 \-.,()&/]+$/;

export type NameErrors = { ar?: 'required' | 'arabicRequired'; en?: 'required' | 'englishChars' };

/** Mirrors the server: Arabic must contain Arabic letters; English only letters, digits, space and - . , ( ) & /. */
export function nameErrors(
  pair: NamePair,
  { enRequired = true }: { enRequired?: boolean } = {},
): NameErrors {
  const ar = cleanName(pair.nameAr);
  const en = cleanName(pair.nameEn);
  const e: NameErrors = {};
  if (!ar) e.ar = 'required';
  else if (!ARABIC_LETTER.test(ar)) e.ar = 'arabicRequired';
  if (!en) {
    if (enRequired) e.en = 'required';
  } else if (!ENGLISH_NAME.test(en)) e.en = 'englishChars';
  return e;
}
export const namesOk = (pair: NamePair, opts?: { enRequired?: boolean }) =>
  Object.keys(nameErrors(pair, opts)).length === 0;

/** Request body fragment: `{ nameAr, nameEn }`, `{ fullNameAr, fullNameEn }` or `{ variantNameAr, variantNameEn }`. */
export function nameBody(pair: NamePair, kind: NameKind = 'name'): Record<string, string | null> {
  const en = cleanName(pair.nameEn);
  return { [`${kind}Ar`]: cleanName(pair.nameAr), [`${kind}En`]: en === '' ? null : en };
}

/** The pair for a copied record: "(نسخة)" on the Arabic name and "(copy)" on the English one. */
export const copyOfNames = (p: NamePair): NamePair => ({
  nameAr: `${p.nameAr} (نسخة)`,
  nameEn: p.nameEn ? `${p.nameEn} (copy)` : '',
});

/** Whether one of these records has the same Arabic name. */
export const nameTaken = (p: NamePair, records: Named[]) =>
  p.nameAr !== '' && records.some((r) => initNames(r).nameAr === p.nameAr);

/** "كحلي" of "صيني" becomes "كحلي (صيني)", in both languages. */
export function qualifyName(p: NamePair, by: Named | '' | null): NamePair {
  const q = initNames(by || null);
  return {
    nameAr: q.nameAr ? `${p.nameAr} (${q.nameAr})` : p.nameAr,
    nameEn: q.nameEn ? `${p.nameEn} (${q.nameEn})` : p.nameEn,
  };
}
