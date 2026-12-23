import type { Bi } from '../i18n';
import type { Named } from '../lib/name';
import { pickName } from '../lib/name';

/** Arabic text with the English one in smaller type under it. Used on printed documents. */
export function BiText({ ar, en }: Bi) {
  return (
    <span className="ds-bi">
      <span lang="ar">{ar}</span>
      {en && en !== ar && <small lang="en" dir="ltr">{en}</small>}
    </span>
  );
}

/** A record's name for paper: Arabic first, English underneath, whatever the UI language is. */
export function PaperName({ record }: { record: Named | null | undefined }) {
  return <BiText ar={pickName(record, 'ar')} en={pickName(record, 'en')} />;
}

/** "From: Fabric Store" in both languages. */
export const labelled = (label: Bi, value: Bi): Bi => ({ ar: `${label.ar}: ${value.ar}`, en: `${label.en}: ${value.en}` });
