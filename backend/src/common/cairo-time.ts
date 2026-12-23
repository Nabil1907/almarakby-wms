/** Dates on paper are the factory's own, whatever time zone the server runs in. */
const parts = (withTime: boolean) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Africa/Cairo',
    dateStyle: 'short',
    ...(withTime ? { timeStyle: 'short' } : {}),
  });
const DATE = parts(false);
const DATE_TIME = parts(true);

/** `2026-12-23` */
export const cairoDate = (d: Date): string => DATE.format(d);
/** `2026-12-23 15:10` */
export const cairoDateTime = (d: Date): string => DATE_TIME.format(d);
