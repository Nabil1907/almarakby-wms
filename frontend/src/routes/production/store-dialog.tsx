import { useState } from 'react';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import { usePermission } from '../../lib/permissions';
import {
  piecesOf,
  useProductionChange,
  type Board,
  type BoardCard,
} from '../../lib/production-board';
import { Choice, NoteField, ProductionDialog } from './production-dialog';
import { SizeBoxes, countsOk, linesOf, totalOf, type Counts } from './size-boxes';

const t = S.prod.store;

/** Whole suits from dressing to the finished goods store. Whoever may receive there does it in one step. */
export function StoreDialog({
  board,
  card,
  onSaved,
  onClose,
}: {
  board: Board;
  card: BoardCard;
  /** Says what happened in its own way, in place of the message in the corner. */
  onSaved?: (what: string) => void;
  onClose: () => void;
}) {
  const name = useName();
  const boxes = card.sizes
    .map((s) => ({
      itemId: s.itemId,
      size: s.size,
      max: Math.min(...card.parts.map((p) => s[p] ?? 0)),
    }))
    .filter((b) => b.max > 0);
  const [counts, setCounts] = useState<Counts>(() =>
    Object.fromEntries(boxes.map((b) => [b.itemId, String(b.max)])),
  );
  const stores = board.stores.filter((s) => s.factoryId === card.factoryId);
  const [picked, setPicked] = useState('');
  const store =
    stores.find((s) => s.id === picked) ?? (stores.length === 1 ? stores[0] : undefined);
  const mayReceive = usePermission(
    'finished.receive',
    store && { factoryId: store.factoryId, warehouseId: store.id },
  );
  const [now, setNow] = useState(true);
  const [paper, setPaper] = useState('');
  const [note, setNote] = useState('');
  const receive = !!store && mayReceive && now;
  const n = totalOf(boxes, counts);
  const pieces = piecesOf(n, card.parts);
  const save = useProductionChange(() => {
    (onSaved ?? notifyOk)(receive ? t.entered(pieces) : t.sent(pieces));
    onClose();
  });
  return (
    <ProductionDialog
      seriesNo={card.seriesNo}
      title={t.hand}
      subtitle={t.have(piecesOf(card.qty, card.parts))}
      confirm={receive ? t.confirmNow(pieces) : t.confirm(pieces)}
      ready={n > 0 && countsOk(boxes, counts) && !!store}
      busy={save.isPending}
      onClose={onClose}
      onConfirm={() =>
        save.mutate({
          path: '/to-store',
          body: {
            seriesId: card.seriesId,
            itemId: card.itemId,
            warehouseId: store!.id,
            note: note.trim() || null,
            lines: linesOf(boxes, counts).filter((l) => l.qty > 0),
            ...(receive ? { receive, paperSerialNo: paper.trim() || null } : {}),
          },
        })
      }
    >
      <SizeBoxes label={t.howMany} boxes={boxes} value={counts} onChange={setCounts} />
      {stores.length > 0 ? (
        <Choice
          label={t.which}
          options={stores.map((s) => ({ value: s.id, label: name(s) }))}
          value={store?.id ?? ''}
          onChange={setPicked}
        />
      ) : (
        <p className="pm-warn" role="status">
          {t.noStore}
        </p>
      )}
      {store && mayReceive && (
        <label className="pm-check">
          <input type="checkbox" checked={now} onChange={(e) => setNow(e.target.checked)} />
          {t.receiveNow}
        </label>
      )}
      {receive && (
        <NoteField label={t.paperNo} placeholder={t.paperPh} value={paper} onChange={setPaper} />
      )}
      <NoteField
        label={S.prod.move.note}
        placeholder={S.prod.move.notePh}
        value={note}
        onChange={setNote}
      />
      {!receive && <p className="pm-left">{t.held}</p>}
    </ProductionDialog>
  );
}
