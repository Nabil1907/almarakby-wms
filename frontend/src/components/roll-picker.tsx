import { S } from '../i18n';
import { formatQty } from '../lib/format';
import { Ltr } from './doc-no';

export interface RollCard {
  id: string;
  /** The number printed on the roll. */
  code: string;
  lot: string;
  location?: string;
  remaining: number;
  partial?: boolean;
}

/** A grid of 140px roll cards; a selected card gets a navy border; mixed lots raise a warning. */
export function RollPicker({
  rolls,
  selected,
  onToggle,
  unit = S.ds.metres,
}: {
  rolls: RollCard[];
  selected: string[];
  onToggle: (id: string) => void;
  unit?: string;
}) {
  const lots = new Set(rolls.filter((r) => selected.includes(r.id)).map((r) => r.lot));
  return (
    <div>
      <div className="ds-rollpick">
        {rolls.map((r) => (
          <button
            key={r.id}
            type="button"
            className={`ds-rp${selected.includes(r.id) ? ' on' : ''}`}
            aria-pressed={selected.includes(r.id)}
            onClick={() => onToggle(r.id)}
          >
            <b>
              <Ltr>{r.code}</Ltr>
            </b>
            <small>
              {S.ds.lot} <Ltr>{r.lot}</Ltr>
              {r.location ? ` · ${r.location}` : ''}
            </small>
            <span>
              {formatQty(r.remaining)} {unit} {r.partial && <em>{S.ds.partial}</em>}
            </span>
          </button>
        ))}
      </div>
      {lots.size > 1 && <div className="ds-warnline">{S.ds.lotMixed}</div>}
    </div>
  );
}
