import { S } from '../../i18n';

export interface SizeBox {
  itemId: string;
  size: string;
  /** The most that can be written; shown as "من X" under the box. */
  max?: number;
  hint?: string;
}
/** What is written in the boxes, by size SKU. */
export type Counts = Record<string, string>;

const whole = (v: string | undefined) => (/^\d{1,6}$/.test(v ?? '') ? Number(v) : NaN);
export const countIn = (v: Counts, id: string) => ((v[id] ?? '') === '' ? 0 : whole(v[id]));
export const totalOf = (boxes: SizeBox[], v: Counts) =>
  boxes.reduce((s, b) => s + (countIn(v, b.itemId) || 0), 0);
/** Every box holds a whole number that is not above what is there. */
export const countsOk = (boxes: SizeBox[], v: Counts) =>
  boxes.every((b) => countIn(v, b.itemId) <= (b.max ?? Infinity));
export const linesOf = (boxes: SizeBox[], v: Counts) =>
  boxes.map((b) => ({ itemId: b.itemId, qty: countIn(v, b.itemId) }));

/** One big number box for each size, like a row of the paper. */
export function SizeBoxes({
  label,
  boxes,
  value,
  onChange,
}: {
  label: string;
  boxes: SizeBox[];
  value: Counts;
  onChange: (v: Counts) => void;
}) {
  return (
    <div role="group" aria-label={label} className="pm-field">
      <div className="pm-label">{label}</div>
      <div className="pm-sizes">
        {boxes.map((b) => {
          const n = countIn(value, b.itemId);
          const bad = Number.isNaN(n) || n > (b.max ?? Infinity);
          return (
            <label key={b.itemId} className="pm-size">
              <b>{b.size}</b>
              <input
                className={`ds-input${bad ? ' bad' : ''}`}
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                aria-invalid={bad}
                value={value[b.itemId] ?? ''}
                onFocus={(e) => e.target.select()}
                onChange={(e) => onChange({ ...value, [b.itemId]: e.target.value.trim() })}
              />
              <span className={bad ? 'ds-neg' : ''}>
                {b.hint ?? (b.max === undefined ? '' : S.prod.move.of(b.max))}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
