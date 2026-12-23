import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { S } from '../i18n';
import { api } from '../lib/api';
import { MD_KEY, useTree, type BaseRow, type Unit } from '../lib/master-data';
import { useName, type Named } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';

const t = S.md;

export interface ItemDetailData {
  id: string;
  code: string;
  variantNameAr: string;
  variantNameEn: string;
  colorHex: string | null;
  isActive: boolean;
  base: BaseRow & { stockUnit: Unit; purchaseUnit: Unit };
  minLevels: { id: string; warehouseId: string | null; minQty: string }[];
  locations: { id: string; locationId: string; location: { id: string; code: string; nameAr: string; nameEn: string; warehouseId: string } }[];
}

export function useItemDetail(id: string | undefined) {
  return useQuery({ queryKey: ['md', 'item', id], queryFn: () => api<ItemDetailData>(`/items/${id}`), enabled: !!id });
}

/** Chips per location, grouped by warehouse. Only the warehouses the user's scopes reach are in the tree. */
export function ItemLocationsEditor({ item }: { item: ItemDetailData }) {
  const qc = useQueryClient();
  const name = useName();
  const { data: tree } = useTree('true');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => setPicked(new Set(item.locations.map((l) => l.locationId))), [item]);
  const save = useMutation({
    mutationFn: () => api(`/items/${item.id}/locations`, { method: 'PUT', json: { locationIds: [...picked] } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MD_KEY });
      notifyOk(t.saved);
    },
  });
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const groups = (tree?.factories ?? []).flatMap((f) => f.warehouses.filter((w) => w.locations.length > 0).map((w) => ({ ...w, factoryLabel: name(f) })));
  return (
    <div className="ds-dsec">
      <h3>{t.items.locations}</h3>
      {groups.length === 0 && <p className="ds-muted">{t.items.noLocations}</p>}
      {groups.map((w) => (
        <WarehouseLocations key={w.id} w={w} picked={picked} onToggle={toggle} />
      ))}
      {groups.length > 0 && (
        <button type="button" className="ds-btn primary" disabled={save.isPending} onClick={() => save.mutate()}>
          {t.save}
        </button>
      )}
    </div>
  );
}

function WarehouseLocations({ w, picked, onToggle }: { w: Named & { id: string; factoryId: string; factoryLabel?: string; locations: (Named & { id: string })[] }; picked: Set<string>; onToggle: (id: string) => void }) {
  const name = useName();
  const can = usePermission('items.edit_location', { warehouseId: w.id, factoryId: w.factoryId });
  return (
    <div style={{ marginBottom: 10 }}>
      <div className="ds-muted ds-small">{name(w)}{w.factoryLabel ? ` · ${w.factoryLabel}` : ''}</div>
      <div className="ds-row" style={{ flexWrap: 'wrap' }}>
        {w.locations.map((l) => (
          <button key={l.id} type="button" disabled={!can} aria-pressed={picked.has(l.id)} className={`ds-chipbtn${picked.has(l.id) ? ' on' : ''}`} onClick={() => onToggle(l.id)}>
            {name(l)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Company-wide minimum plus one per warehouse. */
export function MinLevelsEditor({ item }: { item: ItemDetailData }) {
  const qc = useQueryClient();
  const { data: tree } = useTree('true');
  const name = useName();
  const [rows, setRows] = useState<{ warehouseId: string | null; minQty: string }[]>([]);
  useEffect(() => setRows(item.minLevels.map((m) => ({ warehouseId: m.warehouseId, minQty: String(Number(m.minQty)) }))), [item]);
  const warehouses = (tree?.factories ?? []).flatMap((f) => f.warehouses);
  const save = useMutation({
    mutationFn: () => api(`/items/${item.id}/min-levels`, { method: 'PUT', json: { levels: rows.filter((r) => r.minQty !== '') } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MD_KEY });
      notifyOk(t.saved);
    },
  });
  const set = (i: number, patch: Partial<{ warehouseId: string | null; minQty: string }>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const used = new Set(rows.map((r) => r.warehouseId ?? ''));
  return (
    <div className="ds-dsec">
      <h3>{t.items.minLevels}</h3>
      {rows.map((r, i) => (
        <div key={i} className="ds-row" style={{ marginBottom: 8 }}>
          <select className="ds-input" aria-label={t.warehouse} value={r.warehouseId ?? ''} onChange={(e) => set(i, { warehouseId: e.target.value || null })}>
            <option value="">{t.items.minCompany}</option>
            {warehouses.filter((w) => w.id === r.warehouseId || !used.has(w.id)).map((w) => (
              <option key={w.id} value={w.id}>{name(w)}</option>
            ))}
          </select>
          <input className="ds-input" dir="ltr" style={{ textAlign: 'end', maxWidth: 120 }} inputMode="decimal" aria-label={t.items.minLevels} value={r.minQty} onChange={(e) => set(i, { minQty: e.target.value })} />
          <button type="button" className="ds-btn sm ghost" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label={t.deactivate}>×</button>
        </div>
      ))}
      <div className="ds-row">
        <button type="button" className="ds-btn sm ghost" onClick={() => setRows((r) => [...r, { warehouseId: r.some((x) => x.warehouseId === null) ? (warehouses.find((w) => !used.has(w.id))?.id ?? null) : null, minQty: '' }])}>
          {t.add}
        </button>
        <button type="button" className="ds-btn primary" disabled={save.isPending} onClick={() => save.mutate()}>{t.save}</button>
      </div>
    </div>
  );
}
