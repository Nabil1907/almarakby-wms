import { useState } from 'react';
import { DrawerPending } from '../../components/load-error';
import { S } from '../../i18n';
import { notifyOk } from '../../lib/notify';
import {
  piecesOf,
  useProductionCard,
  useProductionChange,
  type BoardCard,
  type ProductionCard,
} from '../../lib/production-board';
import { NoteField, ProductionDialog } from './production-dialog';
import { SizeBoxes, countsOk, linesOf, totalOf, type Counts } from './size-boxes';

const t = S.prod.count;

/** العدد الفعلي: what was really cut of each size, beside the plan. */
export function CutCountDialog({ card, onClose }: { card: BoardCard; onClose: () => void }) {
  const { data, error } = useProductionCard(card.seriesId, card.itemId);
  if (!data) return <DrawerPending onClose={onClose} error={error} />;
  return <Form card={card} data={data} onClose={onClose} />;
}

function Form({
  card,
  data,
  onClose,
}: {
  card: BoardCard;
  data: ProductionCard;
  onClose: () => void;
}) {
  const [part] = card.parts;
  const boxes = data.sizes.map((s) => ({
    itemId: s.itemId,
    size: s.size,
    hint: t.planned(s.planned),
  }));
  const [counts, setCounts] = useState<Counts>(() =>
    Object.fromEntries(data.sizes.map((s) => [s.itemId, String(s.cut[part] ?? 0)])),
  );
  const [note, setNote] = useState('');
  const n = totalOf(boxes, counts);
  const planned = data.sizes.reduce((s, x) => s + x.planned, 0);
  const save = useProductionChange(() => {
    notifyOk(S.md.saved);
    onClose();
  });
  return (
    <ProductionDialog
      seriesNo={card.seriesNo}
      title={t.title}
      subtitle={t.sub(S.prod.part[part])}
      confirm={t.confirm(piecesOf(n, [part]))}
      ready={n > 0 && countsOk(boxes, counts) && !Number.isNaN(n)}
      busy={save.isPending}
      onClose={onClose}
      onConfirm={() =>
        save.mutate({
          path: '/cut-count',
          body: {
            seriesId: card.seriesId,
            itemId: card.itemId,
            part,
            note: note.trim() || null,
            lines: linesOf(boxes, counts),
          },
        })
      }
    >
      <SizeBoxes label={t.howMany} boxes={boxes} value={counts} onChange={setCounts} />
      <NoteField
        label={S.prod.move.note}
        placeholder={S.prod.move.notePh}
        value={note}
        onChange={setNote}
      />
      <p className="pm-left">{t.versus(n - planned)}</p>
    </ProductionDialog>
  );
}
