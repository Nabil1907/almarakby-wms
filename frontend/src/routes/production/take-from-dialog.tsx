import { Modal } from '@mantine/core';
import { useState } from 'react';
import { S } from '../../i18n';
import type { Maker, OutputLine, SheetCell } from '../../lib/production-output';
import { Choice } from './production-dialog';
import { SizeBoxes, countsOk, linesOf, totalOf, type Counts } from './size-boxes';

const t = S.prod.takeFrom;
const SPLIT = 'split';

/** A box whose number goes down, and the craftsmen who made its pieces. */
export interface Lowered {
  itemId: string;
  size: string;
  less: number;
  makers: Maker[];
}

/** The box, when somebody has to say whose pieces go: several made them, and some stay. */
export function loweredOf(
  itemId: string,
  size: string,
  cell: SheetCell | undefined,
  qty: number,
): Lowered[] {
  if (!cell?.makers || qty >= cell.qty || qty === 0) return [];
  return [{ itemId, size, less: cell.qty - qty, makers: cell.makers }];
}

type Take = NonNullable<OutputLine['takeFrom']>;
interface Picked {
  who: string;
  split: Counts;
}

/** It is the craftsmen's pay, so the pieces come off whoever is chosen here. */
export function TakeFromDialog({
  machine,
  lowered,
  onConfirm,
  onClose,
}: {
  machine: string;
  lowered: Lowered[];
  /** What to take, by size SKU. */
  onConfirm: (take: Record<string, Take>) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<Record<string, Picked>>({});
  const all = lowered.map((l) => {
    // Nobody made that many alone: only the split is left.
    const alone = l.makers.filter((m) => m.qty >= l.less);
    const p = picked[l.itemId] ?? { who: alone.length === 0 ? SPLIT : '', split: {} };
    const boxes = l.makers.map((m) => ({ itemId: m.id, size: m.name, max: m.qty }));
    const chosen = totalOf(boxes, p.split);
    const take: Take | null =
      p.who === ''
        ? null
        : p.who !== SPLIT
          ? [{ workerId: p.who, qty: l.less }]
          : countsOk(boxes, p.split) && chosen === l.less
            ? linesOf(boxes, p.split)
                .filter((x) => x.qty > 0)
                .map((x) => ({ workerId: x.itemId, qty: x.qty }))
            : null;
    return { ...l, alone, p, boxes, chosen, take };
  });
  const ready = all.every((l) => l.take);
  return (
    <Modal
      opened
      onClose={onClose}
      centered
      size={540}
      zIndex={600}
      closeButtonProps={{ 'aria-label': S.common.close, size: 44 }}
      title={
        <span className="pm-head">
          <b>{t.title}</b>
          <span>{t.sub(machine)}</span>
        </span>
      }
    >
      <form
        className="pm-form"
        onSubmit={(e) => {
          e.preventDefault();
          // On a phone this form is drawn from inside another one.
          e.stopPropagation();
          if (ready) onConfirm(Object.fromEntries(all.map((l) => [l.itemId, l.take!])));
        }}
      >
        {all.map((l) => {
          const set = (p: Partial<Picked>) =>
            setPicked((old) => ({ ...old, [l.itemId]: { ...l.p, ...p } }));
          return (
            <div key={l.itemId} className="pm-form">
              {l.alone.length > 0 && (
                <Choice
                  label={t.less(l.size, l.less)}
                  value={l.p.who}
                  onChange={(who) => set({ who })}
                  options={[
                    ...l.alone.map((m) => ({ value: m.id, label: t.made(m.name, m.qty) })),
                    ...(l.less > 1 ? [{ value: SPLIT, label: t.split }] : []),
                  ]}
                />
              )}
              {l.p.who === SPLIT && (
                <>
                  <SizeBoxes
                    label={l.alone.length > 0 ? t.each : t.less(l.size, l.less)}
                    boxes={l.boxes}
                    value={l.p.split}
                    onChange={(split) => set({ split })}
                  />
                  <p className="pm-left" role="status">
                    {t.chosen(l.chosen, l.less)}
                  </p>
                </>
              )}
            </div>
          );
        })}
        <div className="pm-acts">
          <button type="submit" className="ds-btn ok" disabled={!ready}>
            {t.confirm}
          </button>
          <button type="button" className="ds-btn" onClick={onClose}>
            {S.common.cancel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
