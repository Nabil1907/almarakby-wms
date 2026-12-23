import { S } from '../i18n';
import { formatEgp, formatNumber } from '../lib/format';

/** A stock value. Goods that have no cost yet are not worth zero, so a zero that hides them is a dash. */
export const stockValue = (value: string | number | undefined, complete: boolean | undefined) =>
  Number(value ?? 0) === 0 && complete === false ? '—' : formatEgp(Number(value ?? 0));

export const unpricedNote = (items: number | undefined) =>
  items ? S.stk.unpricedItems(formatNumber(items)) : undefined;
