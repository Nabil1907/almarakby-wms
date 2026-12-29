import { IconSearch } from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import { normalizeSearch } from '../lib/search';
import { S } from '../i18n';
import { formatQty } from '../lib/format';
import { ItemCell, type ItemKind } from './item-cell';

export interface PickerItem {
  code: string;
  name: string;
  hex: string;
  kind?: ItemKind;
  category?: string;
  /** Other codes it is known by: those on its swatch cards. */
  aka?: string[];
  /** Available quantity text parts */
  available?: number;
  unit?: string;
}

/** Search plus a category select and a list of items with "+ ضيف" (it becomes "✓ مضاف", disabled, once added). */
export function ItemPickerPanel({
  items,
  categories = [],
  added,
  onAdd,
}: {
  items: PickerItem[];
  categories?: { value: string; label: string }[];
  added: string[];
  onAdd: (code: string) => void;
}) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const shown = useMemo(() => {
    const words = normalizeSearch(q).split(' ').filter(Boolean);
    return items.filter(
      (i) =>
        (!cat || i.category === cat) &&
        words.every((w) =>
          normalizeSearch(`${i.name} ${i.code} ${i.aka?.join(' ') ?? ''}`).includes(w),
        ),
    );
  }, [items, q, cat]);
  return (
    <div>
      <div className="ds-toolbar" style={{ marginBottom: 8 }}>
        <label className="ds-fsearch" style={{ maxWidth: 'none' }}>
          <IconSearch size={16} aria-hidden />
          <input
            className="ds-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={S.ds.pickerSearch}
            aria-label={S.ds.pickerSearch}
          />
        </label>
        {categories.length > 0 && (
          <label className="ds-fsel">
            <span>{S.ds.category}</span>
            <select className="ds-input" value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">{S.ds.all}</option>
              {categories.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="ds-plist">
        {shown.map((i) => {
          const done = added.includes(i.code);
          return (
            <div key={i.code} className="ds-prow">
              <div className="ds-grow">
                <ItemCell name={i.name} code={i.code} hex={i.hex} kind={i.kind} />
                {i.available !== undefined && (
                  <small>
                    {' '}
                    · {S.ds.available} {formatQty(i.available)} {i.unit}
                  </small>
                )}
              </div>
              <button
                type="button"
                className="ds-btn sm"
                disabled={done}
                onClick={() => onAdd(i.code)}
              >
                {done ? `✓ ${S.ds.added}` : S.ds.add}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
