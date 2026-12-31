import type { ProductionPart } from '@prisma/client';
import type { StageCount } from './production-move.repository';
import type { NextStep } from './production-output';
import { workingDaysSince } from './production-days';

/** Where jacket and trousers meet. */
export const DRESSING_NO = 7;
export const CUTTING_NO = 1;
export const PARTS: readonly ProductionPart[] = ['JACKET', 'TROUSERS'];

export interface PersonName {
  id: string;
  fullNameAr: string;
  fullNameEn: string | null;
}

export interface CardSize {
  itemId: string;
  size: string;
  /** Pieces of each part that are here; a part this card does not have is missing. */
  JACKET?: number;
  TROUSERS?: number;
}

export interface BoardCard {
  id: string;
  seriesId: string;
  /** The style-colour. */
  itemId: string;
  stageId: string;
  /** One part, or both when the card is whole suits at dressing. */
  parts: ProductionPart[];
  started: boolean;
  /** Pieces, or suits on a card of both parts. */
  qty: number;
  sizes: CardSize[];
  supervisor: PersonName | null;
  /** Arrival of the oldest pieces still here; null before the start. */
  since: Date | null;
  /** Working days here, without the days off. */
  days: number;
  /** Days above the stage's limit; 0 when it is not late. */
  lateDays: number;
  /** At dressing: pieces of each part still needed to finish the other part's pieces. */
  missing: Partial<Record<ProductionPart, number>>;
  /** At dressing: suits handed to the store and not counted yet. They are not in `qty` or `sizes`. */
  waiting: number;
  /** The first step of the stage that is not finished; null when there are no steps or all are done. */
  step: NextStep | null;
}

export interface BoardRows {
  stages: { id: string; no: number; lateAfterDays: number }[];
  counts: StageCount[];
  /** Suits that wait for the storekeeper's count. */
  waiting: { seriesId: string; itemId: string; sizeItemId: string; qty: number }[];
  receivers: {
    seriesId: string;
    itemId: string;
    part: ProductionPart;
    stageId: string;
    seq: bigint;
    userId: string | null;
    fullNameAr: string | null;
    fullNameEn: string | null;
  }[];
  startedParts: { seriesId: string; itemId: string; part: ProductionPart }[];
  notStarted: {
    seriesId: string;
    itemId: string;
    sizeItemId: string;
    size: string;
    qty: number;
    parts: ProductionPart[];
  }[];
  /** The cutting supervisor of the series' factory, when there is exactly one. */
  cutterOf: (seriesId: string) => PersonName | null;
  /** The first unfinished step of a part of a model in a stage. */
  stepOf: (at: {
    seriesId: string;
    itemId: string;
    stageId: string;
    part: ProductionPart;
  }) => NextStep | null;
  now: Date;
}

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const inOrder = (parts: Iterable<ProductionPart>) => {
  const has = new Set(parts);
  return PARTS.filter((p) => has.has(p));
};
const bySize = (a: CardSize, b: CardSize) => a.size.localeCompare(b.size, 'en', { numeric: true });

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = out.get(k);
    if (list) list.push(r);
    else out.set(k, [r]);
  }
  return out;
}

/** Rules 5, 6, 8 and 9: one card for each series, model and part in a stage, and one for the suits at dressing. */
export function buildCards(rows: BoardRows): BoardCard[] {
  const stages = new Map(rows.stages.map((s) => [s.id, s]));
  const model = (r: { seriesId: string; itemId: string }) => `${r.seriesId}|${r.itemId}`;
  const partsOf = new Map(
    [...groupBy(rows.startedParts, model)].map(([k, list]) => [
      k,
      inOrder(list.map((r) => r.part)),
    ]),
  );
  const waitingOf = groupBy(rows.waiting, (w) => `${model(w)}|${w.sizeItemId}`);
  const receivers = groupBy(rows.receivers, (r) => `${model(r)}|${r.stageId}`);

  const cards: BoardCard[] = [];
  const cutting = rows.stages.find((s) => s.no === CUTTING_NO)!;
  for (const list of groupBy(rows.notStarted, model).values()) {
    const { seriesId, itemId } = list[0];
    for (const part of inOrder(list[0].parts))
      cards.push({
        id: `${seriesId}:${itemId}:${cutting.id}:${part}`,
        seriesId,
        itemId,
        stageId: cutting.id,
        parts: [part],
        started: false,
        qty: sum(list.map((r) => r.qty)),
        sizes: list
          .map((r) => ({ itemId: r.sizeItemId, size: r.size, [part]: r.qty }))
          .sort(bySize),
        supervisor: rows.cutterOf(seriesId),
        since: null,
        days: 0,
        lateDays: 0,
        missing: {},
        waiting: 0,
        step: null,
      });
  }

  const meets = (c: StageCount) => stages.get(c.stageId)!.no === DRESSING_NO;
  const cardOf = (c: StageCount) => `${model(c)}|${c.stageId}|${meets(c) ? '' : c.part}`;
  for (const list of groupBy(rows.counts, cardOf).values()) {
    const { seriesId, itemId, stageId, part } = list[0];
    const stage = stages.get(stageId)!;
    const parts = meets(list[0]) ? (partsOf.get(model(list[0])) ?? [part]) : [part];
    let waiting = 0;
    const sizes = [...groupBy(list, (c) => c.sizeItemId).values()]
      .map((cells): CardSize => {
        const held = meets(cells[0])
          ? sum(
              (waitingOf.get(`${model(cells[0])}|${cells[0].sizeItemId}`) ?? []).map((w) => w.qty),
            )
          : 0;
        waiting += held;
        const size: CardSize = { itemId: cells[0].sizeItemId, size: cells[0].size };
        for (const p of parts) size[p] = (cells.find((c) => c.part === p)?.qty ?? 0) - held;
        return size;
      })
      .sort(bySize);
    const least = (s: CardSize) => Math.min(...parts.map((p) => s[p] ?? 0));
    const most = (s: CardSize) => Math.max(...parts.map((p) => s[p] ?? 0));
    const missing: BoardCard['missing'] = {};
    for (const p of parts) {
      const n = sum(sizes.map((s) => most(s) - (s[p] ?? 0)));
      if (n > 0) missing[p] = n;
    }
    const since = new Date(Math.min(...list.map((c) => c.since.getTime())));
    const days = workingDaysSince(since, rows.now);
    const last = (receivers.get(`${model(list[0])}|${stageId}`) ?? [])
      .filter((r) => parts.includes(r.part))
      .sort((a, b) => Number(b.seq - a.seq))[0];
    cards.push({
      id: `${seriesId}:${itemId}:${stageId}:${parts.join('+')}`,
      seriesId,
      itemId,
      stageId,
      parts,
      started: true,
      qty: sum(sizes.map(least)),
      sizes,
      supervisor: last?.userId
        ? { id: last.userId, fullNameAr: last.fullNameAr!, fullNameEn: last.fullNameEn }
        : null,
      since,
      days,
      lateDays: Math.max(0, days - stage.lateAfterDays),
      missing,
      waiting,
      step: meets(list[0]) ? null : rows.stepOf(list[0]),
    });
  }
  return cards;
}
