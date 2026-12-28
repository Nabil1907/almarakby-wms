import { Menu } from '@mantine/core';
import { IconAlertTriangle, IconDotsVertical } from '@tabler/icons-react';
import { Ltr } from '../../components/doc-no';
import { S } from '../../i18n';
import { useAuth } from '../../lib/auth-store';
import { useItemName, useName } from '../../lib/name';
import { useAnyPermission, usePermission } from '../../lib/permissions';
import {
  piecesOf,
  useProductionChange,
  type BoardCard,
  type BoardStage,
} from '../../lib/production-board';
import { notifyOk } from '../../lib/notify';
import { PARTS } from '../../lib/production';

const t = S.prod.board;

export type CardAction = 'card' | 'move' | 'back' | 'waste' | 'count' | 'undo' | 'store';

/** One model's pieces in one stage. */
export function BoardCardView({
  card: c,
  stages,
  onAct,
  onDrag,
}: {
  card: BoardCard;
  stages: BoardStage[];
  onAct: (what: CardAction) => void;
  onDrag: (card: BoardCard | null) => void;
}) {
  const name = useName();
  const itemName = useItemName();
  const scope = { factoryId: c.factoryId };
  const canMove = usePermission('production.move', scope);
  const canUndo = useAnyPermission(['production.move', 'production.reverse'], scope);
  const stage = stages.find((s) => s.id === c.stageId)!;
  const next = stages.find((s) => s.no === stage.no + 1);
  const canCancel = usePermission('production.reverse', scope);
  const me = useAuth().user?.id;
  const cancel = useProductionChange(() => notifyOk(S.prod.store.cancelled));
  const start = useProductionChange(() => notifyOk(t.started(c.seriesNo)));
  const missing = PARTS.filter((p) => c.missing[p]);
  return (
    <article
      className={`pb-card${c.lateDays > 0 ? ' late' : ''}`}
      draggable={canMove && c.started}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        // Firefox starts no drag without data.
        e.dataTransfer.setData('text/plain', c.seriesNo);
        onDrag(c);
      }}
      onDragEnd={() => onDrag(null)}
    >
      <button
        type="button"
        className="pb-open"
        aria-label={`${S.prod.card.title} ${c.seriesNo}, ${piecesOf(c.qty, c.parts)}`}
        title={itemName(c.model)}
        onClick={() => onAct('card')}
      >
        <span className="top">
          <Ltr className="sno">{c.seriesNo}</Ltr>
          <span className="sw" style={{ background: c.colorHex ?? 'var(--surface2)' }} />
        </span>
        <span className="qty">{piecesOf(c.qty, c.parts)}</span>
        {c.supervisor && <span className="mut">{name(c.supervisor)}</span>}
        {c.step && <span className="mut">{t.step(c.step.no, c.step.of, name(c.step))}</span>}
        {missing.map((p) => (
          <span key={p} className="ds-chip tape">
            {t.waiting(piecesOf(c.missing[p]!, [p]))}
          </span>
        ))}
        {c.waiting > 0 && (
          <span className="ds-chip tape">{t.atStore(piecesOf(c.waiting, c.parts))}</span>
        )}
        {!c.started ? (
          <span className="ds-chip tape">{t.notStarted}</span>
        ) : c.lateDays > 0 ? (
          <span className="ds-chip warn">
            <IconAlertTriangle size={14} aria-hidden /> {t.lateBy(c.lateDays)}
          </span>
        ) : (
          <span className="mut">{t.since(c.days)}</span>
        )}
      </button>
      {c.started && (canMove || canUndo) && (
        <Menu position="bottom-end" zIndex={200} withinPortal>
          <Menu.Target>
            <button type="button" className="pb-more" aria-label={t.more(c.seriesNo)}>
              <IconDotsVertical size={18} aria-hidden />
            </button>
          </Menu.Target>
          <Menu.Dropdown className="pb-menu">
            {canMove && stage.no === 1 && (
              <Menu.Item onClick={() => onAct('count')}>{S.prod.count.title}</Menu.Item>
            )}
            {canMove && (
              <Menu.Item onClick={() => onAct('back')}>
                {stage.no === 1 ? t.skipTo : t.sendBack}
              </Menu.Item>
            )}
            {canMove && <Menu.Item onClick={() => onAct('waste')}>{S.prod.waste.title}</Menu.Item>}
            {c.handovers
              .filter((h) => canCancel || (canMove && h.createdBy.id === me))
              .map((h) => (
                <Menu.Item
                  key={h.id}
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate({ path: `/handovers/${h.id}/cancel`, body: {} })}
                >
                  {S.prod.store.cancel(piecesOf(h.qty, c.parts))}
                </Menu.Item>
              ))}
            {canUndo && <Menu.Item onClick={() => onAct('undo')}>{S.prod.undo.title}</Menu.Item>}
          </Menu.Dropdown>
        </Menu>
      )}
      {canMove && !c.started && (
        <button
          type="button"
          className="ds-btn primary pb-act"
          disabled={start.isPending}
          onClick={() =>
            start.mutate({ path: '/start', body: { seriesId: c.seriesId, itemId: c.itemId } })
          }
        >
          {t.start}
        </button>
      )}
      {canMove && c.started && next && (
        <button type="button" className="ds-btn pb-act" onClick={() => onAct('move')}>
          {t.handTo(name(next))}
        </button>
      )}
      {canMove && c.started && !next && c.qty > 0 && (
        <button type="button" className="ds-btn pb-act" onClick={() => onAct('store')}>
          {S.prod.store.hand}
        </button>
      )}
    </article>
  );
}
