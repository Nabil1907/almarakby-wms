import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { S } from '../i18n';
import { api } from '../lib/api';
import { qs, useTree, type ItemRow, type Paged, type Party } from '../lib/master-data';
import { ownerLabel } from '../lib/item-owner';
import { useItemName, useName } from '../lib/name';
import { usePermission, useScopes } from '../lib/permissions';
import { ItemCell } from './item-cell';

const t = S.md.pickers;

function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

const KIND: Record<
  string,
  'fabric' | 'lining' | 'button' | 'thread' | 'zipper' | 'padding' | 'packing' | 'finished'
> = {
  FABRIC: 'fabric',
  LINING: 'lining',
  BUTTON: 'button',
  THREAD: 'thread',
  ZIPPER: 'zipper',
  PADDING: 'padding',
  PACKING: 'packing',
  FINISHED: 'finished',
};

/** Search-as-you-type over GET /items (the server normalises, so "كتان تركى" finds "كتان تركي"). */
export function ItemPicker({
  onPick,
  categoryId,
  trackingMode,
  placeholder = t.searchItem,
}: {
  onPick: (item: ItemRow) => void;
  categoryId?: string;
  trackingMode?: 'ROLL' | 'QUANTITY';
  placeholder?: string;
}) {
  const itemName = useItemName();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const dq = useDebounced(q);
  const { data } = useQuery({
    queryKey: ['md', 'item-picker', dq, categoryId, trackingMode],
    queryFn: () =>
      api<Paged<ItemRow>>(`/items${qs({ q: dq, categoryId, trackingMode, pageSize: 20 })}`),
    enabled: open,
  });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <div ref={box} style={{ position: 'relative' }}>
      <input
        className="ds-input"
        type="search"
        role="combobox"
        aria-expanded={open}
        value={q}
        placeholder={placeholder}
        aria-label={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
      />
      {open && (
        <ul
          // not "ds-menu": that is the phone menu button, hidden on wide screens
          className="ds-options"
          role="listbox"
          style={{
            position: 'absolute',
            insetInline: 0,
            zIndex: 20,
            maxHeight: 320,
            overflow: 'auto',
            margin: 0,
            padding: 4,
            listStyle: 'none',
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            borderRadius: 10,
          }}
        >
          {(data?.items ?? []).map((i) => (
            <li key={i.id} role="option" aria-selected={false}>
              <button
                type="button"
                className="ds-btn ghost"
                style={{ width: '100%', justifyContent: 'flex-start', border: 0 }}
                onClick={() => {
                  onPick(i);
                  setOpen(false);
                  setQ('');
                }}
              >
                <ItemCell
                  name={itemName(i)}
                  code={i.code}
                  owner={ownerLabel(i)}
                  hex={i.colorHex ?? '#8a93a3'}
                  kind={KIND[i.base.category.code] ?? 'fabric'}
                />
              </button>
            </li>
          ))}
          {data && data.items.length === 0 && (
            <li className="ds-muted" style={{ padding: 10 }}>
              {t.none}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Warehouses from /structure/tree, so only what the user's scopes reach; optionally one kind. */
export function WarehousePicker({
  value,
  onChange,
  kind,
  factoryId,
  label,
  placeholder = t.pickWarehouse,
}: {
  value: string;
  onChange: (id: string) => void;
  kind?: string | string[];
  /** Only this factory's. */
  factoryId?: string;
  label?: string;
  placeholder?: string;
}) {
  const { data } = useTree('true');
  const name = useName();
  const kinds = kind ? ([] as string[]).concat(kind) : null;
  const options = useMemo(
    () =>
      (data?.factories ?? []).flatMap((f) =>
        f.warehouses
          .filter(
            (w) => (!kinds || kinds.includes(w.kind)) && (!factoryId || w.factoryId === factoryId),
          )
          .map((w) => ({ id: w.id, label: `${name(w)} · ${name(f)}` })),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, kinds?.join(), factoryId, name],
  );
  return (
    <label className="ds-lbl">
      {label && <span>{label}</span>}
      <select className="ds-input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Where a transfer goes: any warehouse, also of a factory the user does not work in. */
export function DestinationPicker({
  value,
  onChange,
  label,
  except,
}: {
  value: string;
  onChange: (id: string) => void;
  label: string;
  except?: string;
}) {
  const { data } = useScopes();
  const name = useName();
  const factoryName = (id: string) => name(data?.factories.find((f) => f.id === id));
  return (
    <label className="ds-lbl">
      <span>{label}</span>
      <select className="ds-input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t.pickWarehouse}</option>
        {(data?.warehouses ?? [])
          .filter((w) => w.id !== except)
          .map((w) => (
            <option key={w.id} value={w.id}>{`${name(w)} · ${factoryName(w.factoryId)}`}</option>
          ))}
      </select>
    </label>
  );
}

const PARTY_PATH = { customer: 'customers', supplier: 'suppliers', workshop: 'workshops' } as const;

/** Customer / supplier / workshop picker. Holders of `parties.manage` get "+ ضيف جديد" (calls `onAddNew`). */
export function PartyPicker({
  type,
  value,
  onChange,
  onAddNew,
  label,
}: {
  type: keyof typeof PARTY_PATH;
  value: string;
  onChange: (id: string, party?: Party) => void;
  onAddNew?: () => void;
  label?: string;
}) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const canAdd = usePermission('parties.manage');
  const name = useName();
  const { data } = useQuery({
    queryKey: ['md', 'party-picker', type, dq],
    queryFn: () => api<Paged<Party>>(`/${PARTY_PATH[type]}${qs({ q: dq, pageSize: 30 })}`),
  });
  const items = data?.items ?? [];
  return (
    <div className="ds-lbl">
      {label && <span>{label}</span>}
      <input
        className="ds-input"
        type="search"
        value={q}
        placeholder={t.searchParty}
        aria-label={t.searchParty}
        onChange={(e) => setQ(e.target.value)}
      />
      <select
        className="ds-input"
        value={value}
        onChange={(e) =>
          onChange(
            e.target.value,
            items.find((p) => p.id === e.target.value),
          )
        }
      >
        <option value="" />
        {items.map((p) => (
          <option key={p.id} value={p.id}>
            {name(p)}
            {p.phone ? ` · ${p.phone}` : ''}
          </option>
        ))}
      </select>
      {canAdd && onAddNew && (
        <button type="button" className="ds-btn ghost sm" onClick={onAddNew}>
          {t.addNew}
        </button>
      )}
    </div>
  );
}
