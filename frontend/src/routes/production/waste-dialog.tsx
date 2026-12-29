import { useState } from 'react';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import type { Part } from '../../lib/production';
import {
  piecesOf,
  useProductionChange,
  type Board,
  type BoardCard,
} from '../../lib/production-board';
import { Choice, NoteField, ProductionDialog } from './production-dialog';
import { SizeBoxes, countsOk, linesOf, totalOf, type Counts } from './size-boxes';

const t = S.prod.waste;

/** Ruined pieces: they leave the stage, and the owner is told. */
export function WasteDialog({
  board,
  card,
  onClose,
}: {
  board: Board;
  card: BoardCard;
  onClose: () => void;
}) {
  const name = useName();
  const stage = board.stages.find((s) => s.id === card.stageId)!;
  const boxesOf = (p: Part) =>
    card.sizes
      .filter((s) => (s[p] ?? 0) > 0)
      .map((s) => ({ itemId: s.itemId, size: s.size, max: s[p]! }));
  const present = card.parts.filter((p) => boxesOf(p).length > 0);
  const [picked, setPart] = useState<Part>(present[0] ?? card.parts[0]);
  const part = picked;
  const [counts, setCounts] = useState<Counts>({});
  const [note, setNote] = useState('');
  const boxes = boxesOf(part);
  const n = totalOf(boxes, counts);
  const save = useProductionChange(() => {
    notifyOk(t.done(piecesOf(n, [part])));
    onClose();
  });
  return (
    <ProductionDialog
      seriesNo={card.seriesNo}
      title={t.title}
      subtitle={t.sub(name(stage))}
      confirm={t.confirm(piecesOf(n, [part]))}
      tone="danger"
      ready={n > 0 && countsOk(boxes, counts) && note.trim().length > 1}
      busy={save.isPending}
      onClose={onClose}
      onConfirm={() =>
        save.mutate({
          path: '/waste',
          body: {
            seriesId: card.seriesId,
            itemId: card.itemId,
            part,
            stageId: card.stageId,
            note: note.trim(),
            lines: linesOf(boxes, counts).filter((l) => l.qty > 0),
          },
        })
      }
    >
      {present.length > 1 && (
        <Choice
          label={S.prod.move.which}
          options={present.map((p) => ({ value: p, label: S.prod.part[p] }))}
          value={part}
          onChange={(p) => {
            setPart(p as Part);
            setCounts({});
          }}
        />
      )}
      <SizeBoxes label={t.howMany} boxes={boxes} value={counts} onChange={setCounts} />
      <NoteField label={t.why} placeholder={t.whyPh} value={note} onChange={setNote} />
    </ProductionDialog>
  );
}
