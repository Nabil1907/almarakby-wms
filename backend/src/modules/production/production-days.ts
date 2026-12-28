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
