import Decimal from 'decimal.js';
import { useId } from 'react';
import { formatQty } from '../lib/format';

/** Exact conversion (no floats): 20 gross × 144 = 2,880 pieces. Returns null for empty or invalid input. */
export function convertQty(qty: string, factor: Decimal.Value): Decimal | null {
  const text = qty.trim().replace(',', '.');
  if (text === '' || !/^\d*\.?\d+$/.test(text)) return null;
  try {
    return new Decimal(text).mul(new Decimal(factor));
  } catch {
    return null;
  }
}

/**
 * Quantity field. Shows the unit after the field and, when the item has a purchase factor,
 * the live conversion under it ("20 جروس = 2,880 قطعة").
 */
export function QtyInput({
  value,
  onChange,
  unit,
  stockUnit,
  factor = 1,
  label,
  invalid,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  /** The unit being typed (the purchase unit, e.g. جروس). */
  unit: string;
  /** The stock unit the conversion lands in (e.g. قطعة). */
  stockUnit?: string;
  /** Stock units in one purchase unit (144 for a gross). */
  factor?: Decimal.Value;
  label?: string;
  invalid?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const converted = stockUnit && !new Decimal(factor).eq(1) ? convertQty(value, factor) : null;
  return (
    <div className="ds-lbl" style={{ margin: 0 }}>
      {label && <label htmlFor={id}>{label}</label>}
      <div className="ds-row">
        <input
          id={id}
          className={`ds-input${invalid ? ' bad' : ''}`}
          inputMode="decimal"
          dir="ltr"
          style={{ textAlign: 'end' }}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="ds-muted" style={{ whiteSpace: 'nowrap' }}>
          {unit}
        </span>
      </div>
      {converted && stockUnit && (
        <small aria-live="polite" data-conversion>
          {formatQty(value.replace(',', '.'))} {unit} = {formatQty(converted.toString())} {stockUnit}
        </small>
      )}
    </div>
  );
}
