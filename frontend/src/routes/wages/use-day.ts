import { useQueryClient } from '@tanstack/react-query';
import Decimal from 'decimal.js';
import { useState } from 'react';
import { S } from '../../i18n';
import { newId } from '../../lib/new-id';
import { notifyOk } from '../../lib/notify';
import {
  inBox,
  moneyTyped,
  saveAdvances,
  useWageWrite,
  wageDayKey,
  type AdvanceChange,
  type DayRow,
  type WageDay,
} from '../../lib/wages';

export type Kind = AdvanceChange['kind'];
/** A box that was typed in. It keeps what it had then, so nobody else's change is written over unseen. */
interface Typed {
  text: string;
  loaded: string;
  /** Made once, so pressing save twice records once. */
  id: string;
}
const zero = new Decimal(0);
const keyOf = (r: DayRow, kind: Kind) => `${r.id} ${kind}`;
const savedOf = (r: DayRow, kind: Kind) => (kind === 'POCKET' ? r.pocket : r.advance);
const amountOf = (r: DayRow, kind: Kind) => savedOf(r, kind)?.amount ?? '0.00';
const KINDS: Kind[] = ['POCKET', 'ADVANCE'];

/** What is typed for one day of one factory and not saved yet, and the figures that follow it. */
export function useDay(factoryId: string, data: WageDay, asked: string) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const save = useWageWrite(saveAdvances);

  const text = (r: DayRow, kind: Kind) =>
    typed[keyOf(r, kind)]?.text ?? inBox(savedOf(r, kind)?.amount ?? null);
  /** Null while the box holds no amount. */
  const amount = (r: DayRow, kind: Kind) => moneyTyped(text(r, kind));
  const type = (r: DayRow, kind: Kind, value: string) =>
    setTyped((now) => ({
      ...now,
      [keyOf(r, kind)]: {
        text: value,
        loaded: now[keyOf(r, kind)]?.loaded ?? amountOf(r, kind),
        id: newId(),
      },
    }));

  const cells = data.rows.flatMap((r) =>
    KINDS.flatMap((kind) => {
      const t = typed[keyOf(r, kind)];
      return t ? [{ r, kind, t, amount: moneyTyped(t.text) }] : [];
    }),
  );
  const changes = cells.filter((c) => !c.amount?.eq(c.t.loaded));
  const wrong = changes.filter((c) => !c.amount);

  const today = (r: DayRow) => KINDS.reduce((sum, kind) => sum.plus(amount(r, kind) ?? 0), zero);
  /** What is left for a craftsman after what is typed; null when a price is missing. */
  const left = (r: DayRow) => (r.pay?.left ? new Decimal(r.pay.left).minus(today(r)) : null);

  const send = () =>
    save.mutate(
      {
        factoryId,
        day: data.day,
        changes: changes.map(({ r, kind, t, amount }) => ({
          id: t.id,
          workerId: r.id,
          kind,
          amount: amount!.toFixed(2),
          loaded: t.loaded,
        })),
      },
      {
        onSuccess: (_, sent) => {
          // What was typed while it was on its way stays.
          const ids = new Set(sent.changes.map((c) => c.id));
          setTyped((now) =>
            Object.fromEntries(Object.entries(now).filter(([, t]) => !ids.has(t.id))),
          );
          notifyOk(S.wages.advances.saved(weekdayOf(data.day)));
        },
        // Boxes that someone else changed show the new amount; the others keep what was typed.
        onError: () => {
          const fresh = qc.getQueryData<WageDay>(wageDayKey(factoryId, asked));
          const now = new Map(
            fresh?.rows.flatMap((r) => KINDS.map((k) => [keyOf(r, k), amountOf(r, k)] as const)),
          );
          setTyped((old) =>
            Object.fromEntries(
              Object.entries(old).filter(([key, t]) => (now.get(key) ?? t.loaded) === t.loaded),
            ),
          );
        },
      },
    );

  /** «المعتاد»: the last مصروف of each of these, where the box is empty. Nothing is saved. */
  const fillUsual = (rows: DayRow[]) => {
    for (const r of rows)
      if (r.isActive && r.usual && !r.pocket?.settledOn && amount(r, 'POCKET')?.isZero())
        type(r, 'POCKET', inBox(r.usual));
  };

  return {
    text,
    type,
    today,
    left,
    fillUsual,
    send,
    isBad: (r: DayRow, kind: Kind) => amount(r, kind) === null,
    isDirty: changes.length > 0,
    canSave: changes.length > 0 && wrong.length === 0 && !save.isPending,
    out: data.rows.reduce((sum, r) => sum.plus(today(r)), zero),
    took: data.rows.filter((r) => today(r).gt(0)).length,
  };
}
export type Day = ReturnType<typeof useDay>;

/** "الخميس" */
export const weekdayOf = (date: string) =>
  S.wages.weekdays[new Date(`${date}T12:00:00Z`).getUTCDay() as keyof typeof S.wages.weekdays];
