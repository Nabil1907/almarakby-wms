import { cairoDate } from '../../common/cairo-time';

const DAY = 86_400_000;
const FRIDAY = 5;
/** A Cairo calendar day as a whole number, so days can be counted without a time zone. */
const dayNo = (d: Date) => Math.round(Date.parse(`${cairoDate(d)}T00:00:00Z`) / DAY);
const weekday = (day: number) => new Date(day * DAY).getUTCDay();

/**
 * Working days since the pieces came: Cairo calendar days after the day of arrival, up to today, Fridays not
 * counted. 0 on the day itself.
 */
export function workingDaysSince(arrival: Date, now: Date): number {
  const [from, to] = [dayNo(arrival), dayNo(now)];
  let days = 0;
  for (let d = from + 1; d <= to; d++) if (weekday(d) !== FRIDAY) days++;
  return days;
}

/** The factory's day off. */
export const isDayOff = (d: Date) => weekday(dayNo(d)) === FRIDAY;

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
export const weekNow = (): Week => weekOf(cairoDate(new Date()));
/** The last day on the sheet; what is added to a week that has ended is dated on it. */
export const thursdayOf = (w: Week) =>
  dayText(Math.round(Date.parse(`${w.from}T00:00:00Z`) / DAY) + 5);
