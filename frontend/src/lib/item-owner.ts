import { S } from '../i18n';
import { getLang } from './lang';
import { pickName, type Named } from './name';

export interface OwnedItem {
  customer?: Named | null;
  fabricOrigin?: 'EGYPTIAN' | 'TURKISH' | 'CHINESE' | 'UNKNOWN' | null;
}

/** Whose fabric this is, "عميل: X" or "مصنع: تركي", as on the printed papers. Nothing for other items. */
export function ownerLabel(item: OwnedItem | null | undefined): string | undefined {
  const o = S.stk.fabricOwner;
  if (item?.customer) return `${o.customer}: ${pickName(item.customer, getLang())}`;
  if (item?.fabricOrigin) return `${o.factory}: ${o[item.fabricOrigin]}`;
  return undefined;
}
