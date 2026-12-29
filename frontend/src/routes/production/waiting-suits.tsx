import { Ltr } from '../../components/doc-no';
import { S } from '../../i18n';
import { formatDateTime } from '../../lib/format';
import { useItemName, useName } from '../../lib/name';
import { usePermission } from '../../lib/permissions';
import { piecesOf } from '../../lib/production-board';
import { useWaitingHandovers } from '../../lib/production-store';

const t = S.prod.store;

/** Above the receipts: suits that dressing handed over and nobody counted yet. Nothing when none waits. */
export function WaitingSuits({ onCount }: { onCount: (id: string) => void }) {
  const name = useName();
  const itemName = useItemName();
  const { data } = useWaitingHandovers(usePermission('finished.receive'));
  if (!data?.length) return null;
  return (
    <section className="pw-suits" aria-label={t.waitingTitle}>
      <h2>{t.waitingTitle}</h2>
      <ul>
        {data.map((h) => (
          <li key={h.id}>
            <span className="ds-sw" style={{ background: h.colorHex ?? 'var(--surface2)' }} />
            <div>
              <b>
                <Ltr>{h.seriesNo}</Ltr> ·{' '}
                {piecesOf(
                  h.lines.reduce((s, l) => s + l.sent, 0),
                  h.parts,
                )}
              </b>
              <small>
                {itemName(h.model)} · {name(h.warehouse)}
              </small>
              <small>
                {name(h.createdBy)} · {formatDateTime(h.createdAt)}
              </small>
            </div>
            <button type="button" className="ds-btn primary" onClick={() => onCount(h.id)}>
              {t.countNow}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
