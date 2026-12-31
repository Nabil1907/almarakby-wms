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

/** "17/12", "17 Dec": the day first, without the year, for a table with many dates of the same weeks. */
export function formatDayMonth(value: DateInput): string {
  const en = getLang() === 'en';
  const parts = new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: en ? 'short' : 'numeric',
    timeZone: TIME_ZONE,
  }).formatToParts(new Date(value));
  const part = (type: 'day' | 'month') => parts.find((p) => p.type === type)!.value;
  return `${part('day')}${en ? ' ' : '/'}${part('month')}`;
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

/** "2:35 PM", on the factory's clock. */
export function formatTime(value: DateInput): string {
  return latin(
    new Intl.DateTimeFormat(locale(), { timeStyle: 'short', timeZone: TIME_ZONE }).format(
      new Date(value),
    ),
  );
}

/** Whole-pound amounts as the prototype shows them: "1,450,337 ج" (Latin digits). */
export function formatEgp(value: number | string): string {
  const n = formatNumber(value, { maximumFractionDigits: 0 });
  return getLang() === 'en' ? `EGP ${n}` : `${n} ج`;
}

/** "5 minutes ago"; from the second day on the date itself says more. */
export function formatAgo(value: DateInput, now = Date.now()): string {
  const minutes = Math.round((now - new Date(value).getTime()) / 60_000);
  if (minutes >= 24 * 60) return formatDateTime(value);
  const ago = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  if (minutes < 1) return latin(ago.format(0, 'second'));
  return latin(
    minutes < 60 ? ago.format(-minutes, 'minute') : ago.format(-Math.round(minutes / 60), 'hour'),
  );
}
