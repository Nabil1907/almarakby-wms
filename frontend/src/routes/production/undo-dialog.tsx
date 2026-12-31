import { useState } from 'react';
import { DrawerPending } from '../../components/load-error';
import { S } from '../../i18n';
import { formatDateTime } from '../../lib/format';
import { useName } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import {
  piecesOf,
  useProductionCard,
  useProductionChange,
  type BoardCard,
  type CardMove,
  type ProductionCard,
} from '../../lib/production-board';
import { Choice, NoteField, ProductionDialog } from './production-dialog';

const t = S.prod.undo;

/** From the card's menu: the last move that touched these pieces. */
export function UndoDialog({ card, onClose }: { card: BoardCard; onClose: () => void }) {
  const { data, error } = useProductionCard(card.seriesId, card.itemId);
  if (!data) return <DrawerPending onClose={onClose} error={error} />;
  const last = data.moves
    .filter(
      (m) =>
        !m.undone &&
        m.kind !== 'REVERSAL' &&
        card.parts.includes(m.part) &&
        (m.toStageId === card.stageId || m.fromStageId === card.stageId),
    )
    .at(-1);
  return <UndoMove data={data} move={last} onClose={onClose} />;
}

export function UndoMove({
  data,
  move,
  reasons,
  onUndone,
  onClose,
}: {
  data: ProductionCard;
  move: CardMove | undefined;
  /** Common reasons, to tap instead of typing. */
  reasons?: readonly string[];
  onUndone?: () => void;
  onClose: () => void;
}) {
  const name = useName();
  const [reason, setReason] = useState('');
  const save = useProductionChange(() => {
    notifyOk(t.done);
    onUndone?.();
    onClose();
  });
  const can = !!move?.canUndo;
  return (
    <ProductionDialog
      seriesNo={data.seriesNo}
      title={t.title}
      confirm={t.confirm}
      tone="danger"
      ready={can && reason.trim().length > 1}
      busy={save.isPending}
      onClose={onClose}
      onConfirm={() =>
        save.mutate({ path: `/moves/${move!.id}/undo`, body: { reason: reason.trim() } })
      }
    >
      {move && (
        <p className="pm-left">
          <b>{moveText(move, data, name)}</b>
          <br />
          <span className="ds-muted">
            {name(move.createdBy)} · {formatDateTime(move.createdAt)}
          </span>
        </p>
      )}
      {can ? (
        <>
          {reasons && (
            <Choice
              label={t.why}
              options={reasons.map((r) => ({ value: r, label: r }))}
              value={reason}
              onChange={setReason}
            />
          )}
          <NoteField label={t.why} placeholder={t.whyPh} value={reason} onChange={setReason} />
        </>
      ) : (
        <p className="pm-warn" role="status">
          {t.cannot}
        </p>
      )}
    </ProductionDialog>
  );
}

/** "سلّم 24 جاكت من المكبس للصنايعية" */
export function moveText(
  m: CardMove,
  card: ProductionCard,
  name: ReturnType<typeof useName>,
): string {
  const stage = (id: string | null) => name(card.stages.find((s) => s.id === id));
  // Both parts start with one press and are undone with it, but each has its own line.
  return S.prod.moves[m.kind]({
    n: piecesOf(Math.abs(m.qty), [m.part]),
    less: m.qty < 0,
    from: stage(m.fromStageId),
    to: stage(m.toStageId),
  });
}
