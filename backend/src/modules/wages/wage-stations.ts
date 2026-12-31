import type { Week } from '../production/production-days';
import type { Station } from './wage-account.repository';

const KINDS = ['MACHINE', 'TABLE', 'IRON'];

/** Where a craftsman worked in the week; the machines they are on now when they made nothing in it. */
export function stationsOf(
  outputs: (Station & { workDate: string })[],
  week: Week,
  onNow: Station[],
): Station[] {
  const worked = outputs.filter((o) => o.workDate >= week.from);
  const all = new Map(
    (worked.length ? worked : onNow).map((s) => [
      `${s.kind} ${s.code}`,
      { kind: s.kind, code: s.code },
    ]),
  );
  return [...all.values()].sort(compare);
}

const compare = (a: Station, b: Station) =>
  KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
  a.code.localeCompare(b.code, 'en', { numeric: true });

/** The order of the lists: by machine as they stand in the factory, whoever has none at the end. */
export function byStation(
  a: { name: string; stations: Station[] },
  b: { name: string; stations: Station[] },
): number {
  const [x, y] = [a.stations[0], b.stations[0]];
  if (!x || !y) return Number(!x) - Number(!y) || a.name.localeCompare(b.name, 'ar');
  return compare(x, y) || a.name.localeCompare(b.name, 'ar');
}
