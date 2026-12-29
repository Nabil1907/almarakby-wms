import { useState } from 'react';
import { DrawerPending } from '../../components/load-error';
import { S } from '../../i18n';
import { formatDateTime } from '../../lib/format';
import { useItemName, useName } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import { piecesOf } from '../../lib/production-board';
import { useCountHandover, useHandover, type Handover } from '../../lib/production-store';
import { NoteField, ProductionDialog } from './production-dialog';
import { SizeBoxes, countsOk, linesOf, totalOf, type Counts } from './size-boxes';

const t = S.prod.store;

/** The storekeeper counts the suits that dressing handed over. What is counted becomes the finished goods receipt. */
export function CountDialog({
  id,
  onDone,
  onClose,
}: {
  id: string;
  /** With the receipt that was made. */
  onDone: (receiptId: string) => void;
  onClose: () => void;
}) {
  const { data, error } = useHandover(id);
  if (!data) return <DrawerPending onClose={onClose} error={error} />;
  return <Count handover={data} onDone={onDone} onClose={onClose} />;
}

function Count({
  handover: h,
  onDone,
  onClose,
}: {
  handover: Handover;
  onDone: (receiptId: string) => void;
  onClose: () => void;
}) {
  const name = useName();
  const itemName = useItemName();
  // Empty on purpose: the number written is the number counted.
  const [counts, setCounts] = useState<Counts>({});
  const [paper, setPaper] = useState('');
  const [notes, setNotes] = useState('');
  const boxes = h.lines.map((l) => ({ itemId: l.itemId, size: l.size, max: l.sent }));
  const sent = h.lines.reduce((s, l) => s + l.sent, 0);
  const n = totalOf(boxes, counts);
  const all = boxes.every((b) => (counts[b.itemId] ?? '') !== '');
  const open = h.status === 'PENDING';
  const save = useCountHandover(h.id, (done) => {
    notifyOk(t.entered(piecesOf(n, h.parts)));
    onDone(done.receipt!.id);
  });
  return (
    <ProductionDialog
      seriesNo={h.seriesNo}
      title={t.count}
      subtitle={`${itemName(h.model)}${S.prod.comma}${name(h.warehouse)}`}
      confirm={t.confirmCount(piecesOf(n, h.parts))}
      ready={open && all && n > 0 && countsOk(boxes, counts)}
      busy={save.isPending}
      onClose={onClose}
      onConfirm={() =>
        save.mutate({
          paperSerialNo: paper.trim() || null,
          notes: notes.trim() || null,
          lines: linesOf(boxes, counts),
        })
      }
    >
      <p className="pm-left">
        <b>{t.sentBy(name(h.createdBy), piecesOf(sent, h.parts))}</b>
        <br />
        <span className="ds-muted">
          {formatDateTime(h.createdAt)}
          {h.note && ` · ${h.note}`}
        </span>
      </p>
      {open ? (
        <>
          <SizeBoxes label={t.countEach} boxes={boxes} value={counts} onChange={setCounts} />
          <button
            type="button"
            className="ds-btn"
            onClick={() =>
              setCounts(Object.fromEntries(boxes.map((b) => [b.itemId, String(b.max)])))
            }
          >
            {t.allThere}
          </button>
          <NoteField label={t.paperNo} placeholder={t.paperPh} value={paper} onChange={setPaper} />
          <NoteField
            label={S.prod.move.note}
            placeholder={S.prod.move.notePh}
            value={notes}
            onChange={setNotes}
          />
          {all && n < sent && (
            <p className="pm-warn" role="status">
              {t.short(piecesOf(sent - n, h.parts))}
            </p>
          )}
        </>
      ) : (
        <p className="pm-warn" role="status">
          {h.status === 'CONFIRMED' ? t.wasReceived : t.wasCancelled}
        </p>
      )}
    </ProductionDialog>
  );
}
