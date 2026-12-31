import { useState } from 'react';
import { PrintButton } from '../../components/print-button';
import { DrawerPending } from '../../components/load-error';
import { SideDrawer } from '../../components/side-drawer';
import { StatusChip } from '../../components/status-chip';
import { S } from '../../i18n';
import { formatDateTime, formatDayMonth } from '../../lib/format';
import { useItemName, useName } from '../../lib/name';
import {
  piecesOf,
  useProductionCard,
  type CardMove,
  type ProductionCard,
  type StageLine,
} from '../../lib/production-board';
import { UndoMove, moveText } from './undo-dialog';

const t = S.prod.card;

/** كارت التشغيل: the paper's seven stages, a line for each part, and every move under them. */
export function CardDrawer({ cardRef, onClose }: { cardRef: string; onClose: () => void }) {
  const [seriesId, itemId] = cardRef.split('_');
  const name = useName();
  const itemName = useItemName();
  const { data: c, error } = useProductionCard(seriesId, itemId);
  const [undoing, setUndoing] = useState<CardMove | null>(null);
  if (!c) return <DrawerPending onClose={onClose} error={error} />;
  const sizes = c.sizes.filter((s) => s.planned > 0 || Object.values(s.cut).some((n) => n > 0));
  // Suits that were cut: a jacket without trousers is not one. Before the start, the plan.
  const suits = sizes.reduce(
    (sum, s) => sum + (c.started ? Math.min(...c.parts.map((p) => s.cut[p] ?? 0)) : s.planned),
    0,
  );
  return (
    <>
      <SideDrawer
        wide
        open
        onClose={undoing ? noop : onClose}
        title={`${t.title} · ${c.seriesNo}`}
        lead={
          <span className="ds-sw big" style={{ background: c.colorHex ?? 'var(--surface2)' }} />
        }
        subtitle={[
          itemName(c.model),
          piecesOf(suits, c.parts),
          c.customer ? name(c.customer) : t.own,
          name(c.factory),
        ].join(S.prod.comma)}
        chip={
          !c.started ? (
            <StatusChip tone="tape" label={S.prod.board.notStarted} />
          ) : c.isClosed ? (
            <StatusChip tone="muted" label={S.fin.m.seriesClosed} />
          ) : undefined
        }
        footer={
          <>
            <PrintButton
              label={t.print}
              path={`/production/cards/${seriesId}/${itemId}/pdf`}
              fileName={`production-card-${c.seriesNo}`}
              perms={['production.view']}
            />
            {!c.isClosed && (
              <PrintButton
                label={S.prod.scan.print}
                path={`/production/tags/${seriesId}/pdf?itemId=${itemId}`}
                fileName={`scan-cards-${c.seriesNo}`}
                perms={['production.view']}
              />
            )}
          </>
        }
      >
        <Sizes card={c} sizes={sizes} />
        <Stages card={c} />
        {c.waiting.map((h) => (
          <p key={h.id} className="pm-warn" role="status">
            {S.prod.store.line(piecesOf(h.qty, c.parts), name(h.warehouse), name(h.createdBy))}
          </p>
        ))}
        <History card={c} onUndo={setUndoing} />
      </SideDrawer>
      {undoing && <UndoMove data={c} move={undoing} onClose={() => setUndoing(null)} />}
    </>
  );
}
/** Escape closes the dialog on top, not the card under it. */
const noop = () => undefined;

function Sizes({ card: c, sizes }: { card: ProductionCard; sizes: ProductionCard['sizes'] }) {
  return (
    <div className="pc-sizes">
      {sizes.map((s) => {
        const off = c.started ? c.parts.filter((p) => (s.cut[p] ?? 0) !== s.planned) : [];
        const cut = Math.min(...c.parts.map((p) => s.cut[p] ?? 0));
        return (
          <span key={s.itemId}>
            {t.size} <b>{s.size}</b>: {c.started && off.length === 0 ? cut : s.planned}
            {off.map((p) => (
              <small key={p}> · {t.cut(piecesOf(s.cut[p] ?? 0, [p]))}</small>
            ))}
          </span>
        );
      })}
    </div>
  );
}

function Stages({ card: c }: { card: ProductionCard }) {
  const name = useName();
  return (
    <div className="ds-tbl pc-stages">
      <table>
        <thead>
          <tr>
            {[t.stage, t.part, t.count, t.received, t.delivered, t.supervisor, t.notes].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {c.lines.map(({ stageId, lines }) =>
            lines.map((l, i) => (
              <tr key={`${stageId}-${l.part}`} className={i === lines.length - 1 ? 'end' : ''}>
                {i === 0 && (
                  <th scope="rowgroup" rowSpan={lines.length}>
                    {name(c.stages.find((s) => s.id === stageId))}
                  </th>
                )}
                <Line line={l} />
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}

function Line({ line: l }: { line: StageLine }) {
  const name = useName();
  const was = !!l.receivedAt;
  return (
    <>
      <td className="mut">{S.prod.part[l.part]}</td>
      <td>{was ? l.count : '-'}</td>
      <td>
        {l.receivedAt ? formatDayMonth(l.receivedAt) : '-'}
        {l.returned && <StatusChip tone="tape" label={t.returned} />}
      </td>
      <td>
        {l.deliveredAt ? formatDayMonth(l.deliveredAt) : '-'}
        {l.partial && <StatusChip tone="tape" label={t.partial} />}
      </td>
      <td>{l.supervisor ? name(l.supervisor) : '-'}</td>
      <td className="notes">{l.notes.join(S.prod.comma)}</td>
    </>
  );
}

function History({ card: c, onUndo }: { card: ProductionCard; onUndo: (m: CardMove) => void }) {
  const name = useName();
  if (c.moves.length === 0) return null;
  const sizeOf = new Map(c.sizes.map((s) => [s.itemId, s.size]));
  return (
    <section className="ds-dsec">
      <h3>{t.history}</h3>
      <ol className="pc-moves">
        {c.moves.map((m) => (
          <li key={m.id} className={m.undone ? 'undone' : ''}>
            <div>
              <b>{moveText(m, c, name)}</b>
              {m.undone && <StatusChip tone="muted" label={t.undone} />}
              <small>
                {m.lines
                  .map((l) => `${sizeOf.get(l.itemId)}: ${l.qty}`)
                  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
                  .join(' · ')}
              </small>
              {m.note && <small className="note">{m.note}</small>}
              <small>
                {formatDateTime(m.createdAt)} · {name(m.createdBy)}
                {m.supervisor && m.kind !== 'START' && ` · ${t.to(name(m.supervisor))}`}
              </small>
            </div>
            {m.canUndo && (
              <button type="button" className="ds-btn ghost sm" onClick={() => onUndo(m)}>
                {S.prod.undo.short}
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
