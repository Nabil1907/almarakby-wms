import type { WageAdvanceKind } from '@prisma/client';
import Decimal from 'decimal.js';
import { weekOf, type Week } from '../production/production-days';

/** One row of the output ledger, as pay sees it. */
export interface PayOutput {
  id: string;
  workerId: string;
  stepId: string;
  seriesId: string;
  qty: number;
  workDate: string;
  /** The price a payday used for it, or for the row it takes from. */
  settledPrice: Decimal.Value | null;
}
/** Pocket money or an advance that was not cancelled. */
export interface PayMoney {
  id: string;
  workerId: string;
  kind: WageAdvanceKind;
  amount: Decimal.Value;
  takenOn: string;
}
export interface PriceRow {
  stepId: string;
  price: Decimal.Value;
  /** A Saturday. */
  fromWeek: string;
}
export type PriceOf = (stepId: string, week: string) => Decimal | null;

/**
 * The price of a step in a week: the latest that is not after it. The first price of a step also covers the weeks
 * before it, so one that was forgotten can still be written on payday.
 */
export function priceBook(rows: PriceRow[]): PriceOf {
  const bySteps = new Map<string, PriceRow[]>();
  for (const r of [...rows].sort((a, b) => (a.fromWeek < b.fromWeek ? -1 : 1)))
    bySteps.set(r.stepId, [...(bySteps.get(r.stepId) ?? []), r]);
  return (stepId, week) => {
    const own = bySteps.get(stepId);
    const row = own && (own.filter((r) => r.fromWeek <= week).at(-1) ?? own[0]);
    return row ? new Decimal(row.price) : null;
  };
}

/** Rule 6: the settled price where there is one, else the price in force in the week of the row. */
export function priceOfRow(o: PayOutput, priceOf: PriceOf): Decimal | null {
  return o.settledPrice !== null
    ? new Decimal(o.settledPrice)
    : priceOf(o.stepId, weekOf(o.workDate).from);
}

/** What a craftsman made and took up to the end of a week. Null where a price is missing. */
export interface Account {
  /** Of the week itself. */
  pieces: number;
  piecePay: Decimal | null;
  pocketMoney: Decimal;
  advances: Decimal;
  /** Everything open from the weeks before, in one figure: below zero when the craftsman owes it. */
  before: Decimal | null;
  net: Decimal | null;
  /** Steps with output here and no price. */
  missing: Set<string>;
}

/** Adds up the rows of one craftsman. `outputs` and `money` are the rows of the account, none after the week. */
export function accountOf(
  outputs: PayOutput[],
  money: PayMoney[],
  priceOf: PriceOf,
  week: Week,
): Account {
  const zero = new Decimal(0);
  const missing = new Set<string>();
  let pieces = 0;
  let piecePay: Decimal | null = zero;
  let made: Decimal | null = zero;
  for (const o of outputs) {
    const price = priceOfRow(o, priceOf);
    if (!price) missing.add(o.stepId);
    const amount = price?.mul(o.qty);
    if (o.workDate >= week.from) {
      pieces += o.qty;
      piecePay = amount && piecePay ? piecePay.plus(amount) : null;
    } else made = amount && made ? made.plus(amount) : null;
  }
  const taken = (rows: PayMoney[]) => rows.reduce((s, m) => s.plus(m.amount), zero);
  const inWeek = money.filter((m) => m.takenOn >= week.from);
  const pocketMoney = taken(inWeek.filter((m) => m.kind === 'POCKET'));
  const advances = taken(inWeek.filter((m) => m.kind === 'ADVANCE'));
  const before = made && made.minus(taken(money.filter((m) => m.takenOn < week.from)));
  return {
    pieces,
    piecePay,
    pocketMoney,
    advances,
    before,
    net: piecePay && before && piecePay.minus(pocketMoney).minus(advances).plus(before),
    missing,
  };
}

/** Rows of many people, by person. */
export function byWorker<T extends { workerId: string }>(rows: T[]): Map<string, T[]> {
  const all = new Map<string, T[]>();
  for (const r of rows) {
    const own = all.get(r.workerId);
    if (own) own.push(r);
    else all.set(r.workerId, [r]);
  }
  return all;
}
