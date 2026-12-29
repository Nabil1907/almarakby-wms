import { IconX } from '@tabler/icons-react';
import Decimal from 'decimal.js';
import { S } from '../i18n';
import { formatQty } from '../lib/format';
import { Ltr } from './doc-no';

export interface RollRow {
  lot: string;
  supplierLength: string;
  measured: string;
  /** Instead of a length: what the scale said. */
  weight?: string;
}

const dec = (v: string) => {
  try {
    return v.trim() === '' ? null : new Decimal(v.trim().replace(',', '.'));
  } catch {
    return null;
  }
};

/** A roll nobody measured is as long as the supplier wrote on it. */
export const measuredOf = (r: RollRow): string => r.measured.trim() || r.supplierLength.trim();

/** Difference between the measured and the supplier's length; negative = shortage. */
export function rollDiff(r: RollRow): Decimal | null {
  const s = dec(r.supplierLength);
  const m = dec(r.measured);
  return s && m ? m.minus(s) : null;
}

/**
 * Receipt rolls: lot, supplier length, measured length, a live difference, remove.
 * A measured cell shorter than the supplier length turns --warn-soft with a --warn border.
 */
export function RollInputTable({
  rows,
  onChange,
  unit = S.ds.metres,
}: {
  rows: RollRow[];
  onChange: (rows: RollRow[]) => void;
  unit?: string;
}) {
  const set = (i: number, patch: Partial<RollRow>) =>
    onChange(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const last = rows[rows.length - 1]?.lot ?? '';
  const totals = rows.reduce(
    (a, r) => ({
      sup: a.sup.plus(dec(r.supplierLength) ?? 0),
      act: a.act.plus((r.weight?.trim() ? null : dec(measuredOf(r))) ?? 0),
    }),
    { sup: new Decimal(0), act: new Decimal(0) },
  );
  const short = totals.act.minus(totals.sup);
  return (
    <div>
      <div className="ds-tbl inputs">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{S.ds.rollNo}</th>
              <th>
                {S.ds.supplierLength} ({unit})
              </th>
              <th>{S.ds.measuredLength}</th>
              <th>{S.cyc.kg.weight}</th>
              <th className="num">{S.ds.diff}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const diff = rollDiff(r);
              const bad = !!diff && diff.isNegative() && !diff.isZero();
              return (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>
                    <input
                      className="ds-input"
                      dir="ltr"
                      value={r.lot}
                      aria-label={S.ds.rollNo}
                      onChange={(e) => set(i, { lot: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      className="ds-input"
                      dir="ltr"
                      inputMode="decimal"
                      value={r.supplierLength}
                      aria-label={S.ds.supplierLength}
                      onChange={(e) => set(i, { supplierLength: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      className={`ds-input${bad ? ' bad' : ''}`}
                      dir="ltr"
                      inputMode="decimal"
                      value={r.measured}
                      placeholder={r.weight ? undefined : r.supplierLength}
                      aria-label={S.ds.measuredLength}
                      disabled={!!r.weight}
                      onChange={(e) => set(i, { measured: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      className="ds-input"
                      dir="ltr"
                      inputMode="decimal"
                      value={r.weight ?? ''}
                      aria-label={S.cyc.kg.weight}
                      disabled={!!r.measured}
                      onChange={(e) => set(i, { weight: e.target.value })}
                    />
                  </td>
                  <td className={`num${bad ? ' ds-neg' : ''}`}>
                    {diff && !diff.isZero() ? <Ltr>{formatQty(diff.toString())}</Ltr> : '—'}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="ds-x"
                      aria-label={S.common.remove}
                      onClick={() => onChange(rows.filter((_, n) => n !== i))}
                    >
                      <IconX size={16} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="ds-flf">
        <button
          type="button"
          className="ds-btn sm"
          onClick={() => onChange([...rows, { lot: last, supplierLength: '', measured: '' }])}
        >
          {S.ds.addRoll}
        </button>
        <button
          type="button"
          className="ds-btn sm"
          onClick={() =>
            onChange([
              ...rows,
              ...Array.from({ length: 5 }, () => ({ lot: last, supplierLength: '', measured: '' })),
            ])
          }
        >
          {S.ds.addFiveRolls}
        </button>
        <span className="ds-sum">
          {formatQty(rows.length)} · {formatQty(totals.sup.toString())} ·{' '}
          {formatQty(totals.act.toString())}
          {short.isNegative() && !short.isZero() && (
            <b className="ds-neg">
              {' '}
              · {S.ds.shortage} <Ltr>{formatQty(short.toString())}</Ltr>
            </b>
          )}
        </span>
      </div>
    </div>
  );
}
