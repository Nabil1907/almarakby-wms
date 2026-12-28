/**
 * Formatters. Always Latin digits (123, never ١٢٣), month names and separators follow the UI language
 * otherwise. The locale tag forces the Latin numbering system, and `latin()` is a safety
 * net for runtimes with partial ICU data.
 */
import { getLang } from './lang';

/** Arabic or English month names and separators, always Latin digits (`-u-nu-latn`). */
export const localeOf = (lang: 'ar' | 'en') =>
  lang === 'en' ? 'en-GB-u-nu-latn' : 'ar-EG-u-nu-latn';
const locale = () => localeOf(getLang());
export const TIME_ZONE = 'Africa/Cairo';

const ARABIC_INDIC = /[٠-٩]/g;
const EASTERN_ARABIC_INDIC = /[۰-۹]/g;

export function latin(text: string): string {
  return text
    .replace(ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(EASTERN_ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function formatNumber(value: number | string, options?: Intl.NumberFormatOptions): string {
  return latin(new Intl.NumberFormat(locale(), options).format(Number(value)));
}

/** Quantities and lengths: up to 3 decimals, no trailing zeros. */
export function formatQty(value: number | string): string {
  return formatNumber(value, { maximumFractionDigits: 3 });
}

/** Money: always 2 decimals. */
export function formatMoney(value: number | string, currency = 'EGP'): string {
  return formatNumber(value, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

type DateInput = Date | string | number;

/** Pounds as everywhere else; another currency by its code, held left to right so Arabic text cannot reorder it. */
export function formatAmount(value: number | string, currency: string): string {
  if (currency === 'EGP') return formatMoney(value);
  const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `\u2066${formatNumber(value, digits)} ${currency}\u2069`;
}

export function formatDate(value: DateInput): string {
  return latin(
    new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeZone: TIME_ZONE }).format(
      new Date(value),
    ),
  );
}

/** `17/12`: day and month only, for a table with many dates of the same weeks. */
export function formatDayMonth(value: DateInput): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'numeric',
    timeZone: TIME_ZONE,
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('day')}/${part('month')}`;
}

export function formatDateTime(value: DateInput): string {
  return latin(
    new Intl.DateTimeFormat(locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: TIME_ZONE,
    }).format(new Date(value)),
  );
}

/** Whole-pound amounts as the prototype shows them: "1,450,337 ج" (Latin digits). */
export function formatEgp(value: number | string): string {
  const n = formatNumber(value, { maximumFractionDigits: 0 });
  return getLang() === 'en' ? `EGP ${n}` : `${n} ج`;
}
