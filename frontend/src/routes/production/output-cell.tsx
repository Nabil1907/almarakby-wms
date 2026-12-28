import { useState } from 'react';
import { S } from '../../i18n';
import { latin } from '../../lib/format';

const t = S.prod.output;

/**
 * One box of the sheet. It is saved when the cursor leaves it. A number that cannot be stays red with the limit under
 * it, and is not saved.
 */
export function OutputCell({
  label,
  qty,
  before,
  max,
  done,
  disabled,
  onSave,
}: {
  label: string;
  qty: number;
  before: number;
  /** The most that can be written here. */
  max: number;
  /** The step finished this size. */
  done: boolean;
  disabled: boolean;
  onSave: (qty: number) => Promise<unknown>;
}) {
  const saved = qty === 0 ? '' : String(qty);
  /** What is written and not saved yet. */
  const [draft, setDraft] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const text = draft ?? saved;
  const n = text === '' ? 0 : /^\d{1,6}$/.test(text) ? Number(text) : NaN;
  const wrong = Number.isNaN(n) || (n > qty && n > max);
  const bad = draft !== null && (refused === draft || (wrong && refused !== null));

  const leave = () => {
    if (draft === null) return;
    if (n === qty) {
      setDraft(null);
      setRefused(null);
    } else if (wrong) setRefused(draft);
    else {
      const sent = draft;
      setRefused(null);
      onSave(n).then(
        () => setDraft((d) => (d === sent ? null : d)),
        () => setRefused(sent),
      );
    }
  };
  return (
    <>
      <input
        className={`ds-input pw-cell${bad ? ' bad' : done ? ' done' : ''}`}
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        aria-label={label}
        aria-invalid={bad}
        disabled={disabled}
        value={text}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setDraft(latin(e.target.value).trim());
          setRefused(null);
        }}
        onBlur={leave}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          setDraft(null);
          setRefused(null);
        }}
      />
      {bad ? (
        <small className="ds-neg" role="alert">
          {t.most(max)}
        </small>
      ) : (
        before > 0 && <small>{t.before(before)}</small>
      )}
    </>
  );
}

const STEP: Record<string, [row: number, col: number]> = {
  Enter: [1, 0],
  ArrowDown: [1, 0],
  ArrowUp: [-1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

/** Enter and the arrows walk over the boxes like a spreadsheet, past the closed ones. */
export function walkCells(e: React.KeyboardEvent<HTMLTableElement>) {
  const move = STEP[e.key];
  const from = e.target as HTMLElement;
  if (!move || from.tagName !== 'INPUT') return;
  e.preventDefault();
  const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
  const [down, side] = [move[0], move[1] * (rtl ? -1 : 1)];
  const grid = [...e.currentTarget.tBodies].flatMap((b) => [...b.rows]);
  const cell = from.closest('td')!;
  let [r, c] = [grid.indexOf(cell.parentElement as HTMLTableRowElement), cell.cellIndex];
  for (;;) {
    r += down;
    c += side;
    const next = grid[r]?.cells[c];
    if (!next) return;
    const input = next.querySelector<HTMLInputElement>('input:not(:disabled)');
    if (input) return input.focus();
  }
}
