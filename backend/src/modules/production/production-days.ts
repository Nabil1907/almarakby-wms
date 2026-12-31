import { cairoDate } from '../../common/cairo-time';

const DAY = 86_400_000;
/** The factory's days off, as `Date.getUTCDay()` numbers them. The only place that says so. */
const SUNDAY = 0;
const FRIDAY = 5;
const DAYS_OFF: readonly number[] = [SUNDAY, FRIDAY];
/** A Cairo calendar day as a whole number, so days can be counted without a time zone. */
const dayNo = (d: Date) => Math.round(Date.parse(`${cairoDate(d)}T00:00:00Z`) / DAY);
const weekday = (day: number) => new Date(day * DAY).getUTCDay();

/**
 * Working days since the pieces came: Cairo calendar days after the day of arrival, up to today, without
 * the days off. 0 on the day itself.
 */
export function workingDaysSince(arrival: Date, now: Date): number {
  const [from, to] = [dayNo(arrival), dayNo(now)];
  let days = 0;
  for (let d = from + 1; d <= to; d++) if (!DAYS_OFF.includes(weekday(d))) days++;
  return days;
}

/** Nobody works on it: its hours make nothing late. Work done on it still counts. */
export const isDayOff = (d: Date) => DAYS_OFF.includes(weekday(dayNo(d)));

/** A week of the paper sheet, as Cairo dates. Friday work counts in the week that is ending. */
export interface Week {
  /** Saturday. */
  from: string;
  /** Friday. */
  to: string;
}

const dayText = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

/** The Saturday to Friday week that holds this date (`2026-12-23`). */
export function weekOf(date: string): Week {
  const day = Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
  const from = day - ((weekday(day) + 1) % 7);
  return { from: dayText(from), to: dayText(from + 6) };
}
/** The same date some days later or earlier. */
export const addDays = (date: string, days: number) =>
  dayText(Math.round(Date.parse(`${date}T00:00:00Z`) / DAY) + days);
export const weekNow = (): Week => weekOf(cairoDate(new Date()));
/** The last day on the sheet; what is added to a week that has ended is dated on it. */
export const thursdayOf = (w: Week) => addDays(w.from, 5);
