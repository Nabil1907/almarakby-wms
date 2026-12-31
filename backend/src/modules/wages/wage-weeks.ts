import { addDays, weekNow, weekOf, type Week } from '../production/production-days';

/** The last week that ended: the only one that can be paid (assumption A1). */
export const payWeek = (): Week => weekOf(addDays(weekNow().from, -7));
/** Craftsmen are paid on the Saturday after their week. */
export const paydayOf = (w: Pick<Week, 'to'>) => addDays(w.to, 1);
/** The weeks a price can start from: the one being paid, the running one, the next. */
export const priceWeeks = (): string[] => {
  const now = weekNow().from;
  return [addDays(now, -7), now, addDays(now, 7)];
};
/** A Cairo date as the database keeps it. */
export const asDate = (date: string) => new Date(`${date}T00:00:00Z`);
export const dateText = (d: Date) => d.toISOString().slice(0, 10);
