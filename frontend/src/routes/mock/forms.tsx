import { IconX } from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Field, FormPage } from '../../components/form-page';
import { ItemCell } from '../../components/item-cell';
import { ItemPickerPanel, type PickerItem } from '../../components/item-picker-panel';
import { PageHeader } from '../../components/page-header';
import { QtyInput } from '../../components/qty-input';
import { RollInputTable, type RollRow } from '../../components/roll-input-table';
import { Ltr } from '../../components/doc-no';
import { S } from '../../i18n';
import { formatNumber } from '../../lib/format';
import { notifyOk } from '../../lib/notify';
import * as M from '../../mock/data';

const t = S.ds;
const m = S.ds.m;

const pickerItems = (wh?: string): PickerItem[] =>
  M.items.map((i) => ({
    code: i.code,
    name: M.itemName(i.code),
    hex: i.hex,
    kind: M.itemKind(i.code),
    category: M.baseOf(i.code)?.cat,
    available: wh ? M.stockByWhOf(wh, i.code) : M.balanceOf(i.code),
    unit: M.baseOf(i.code)?.unit,
  }));
const categories = Object.entries(M.CATEGORIES).map(([value, c]) => ({ value, label: c.name }));

function WarehouseSelect({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <Field label={label}>
      <select className="ds-input" value={value} onChange={(e) => onChange(e.target.value)}>
        {M.warehouses.map((w) => (
          <option key={w.id} value={w.id}>{M.whFull(w.id)}</option>
        ))}
      </select>
    </Field>
  );
}

export function ReceiptNewRoute() {
  const navigate = useNavigate();
  const [wh, setWh] = useState('F1-FAB');
  const [added, setAdded] = useState<string[]>(['TW-02']);
  const [rolls, setRolls] = useState<RollRow[]>([
    { lot: 'B-301', supplierLength: '52.0', measured: '52.0' },
    { lot: 'B-301', supplierLength: '50.5', measured: '49.1' },
    { lot: 'B-301', supplierLength: '51.2', measured: '51.2' },
  ]);
  const [accessory, setAccessory] = useState({ inv: '15', act: '15' });
  const items = useMemo(() => pickerItems(wh), [wh]);
  return (
    <>
      <PageHeader title={t.pages.receiptNew[0]} subtitle={t.pages.receiptNew[1]} />
      <FormPage
        header={
          <div className="ds-three">
            <WarehouseSelect label={m.warehouse} value={wh} onChange={setWh} />
            <Field label={m.supplier}><input className="ds-input" defaultValue="بورصة تكستيل (تركيا)" /></Field>
            <Field label={m.invoice}><input className="ds-input" dir="ltr" defaultValue="5688" /></Field>
          </div>
        }
        lines={
          <>
            {added.map((code) => {
              const base = M.baseOf(code);
              const roll = M.CATEGORIES[base?.cat ?? 'pak'].roll;
              return (
                <div className="ds-fline" key={code}>
                  <div className="ds-flh">
                    <ItemCell name={M.itemName(code)} code={code} hex={M.itemHex(code)} kind={M.itemKind(code)} />
                    <button type="button" className="ds-x" aria-label={S.common.remove} onClick={() => setAdded(added.filter((c) => c !== code))}><IconX size={16} /></button>
                  </div>
                  {roll ? (
                    <RollInputTable rows={rolls} onChange={setRolls} />
                  ) : (
                    <div className="ds-two">
                      <QtyInput label={`${m.invoice} (${base?.buyUnit})`} unit={base?.buyUnit ?? ''} stockUnit={base?.unit} factor={base?.factor ?? 1} value={accessory.inv} onChange={(v) => setAccessory({ ...accessory, inv: v })} />
                      <QtyInput label={`${m.actual} (${base?.buyUnit})`} unit={base?.buyUnit ?? ''} stockUnit={base?.unit} factor={base?.factor ?? 1} value={accessory.act} onChange={(v) => setAccessory({ ...accessory, act: v })} />
                    </div>
                  )}
                </div>
              );
            })}
          </>
        }
        picker={<ItemPickerPanel items={items} categories={categories} added={added} onAdd={(c) => setAdded([...added, c])} />}
        summary={<span>{formatNumber(added.length)} · {formatNumber(rolls.length)}</span>}
        actions={
          <>
            <button type="button" className="ds-btn primary" onClick={() => { notifyOk(m.saveReceipt); navigate('/receipts'); }}>{m.saveReceipt}</button>
            <button type="button" className="ds-btn" onClick={() => navigate('/receipts')}>{t.cancel}</button>
          </>
        }
      />
    </>
  );
}

export function CountNewRoute() {
  const navigate = useNavigate();
  const lines = M.rolls.filter((r) => r.code === 'TK-01' || r.code === 'TT-01').slice(0, 5);
  const [found, setFound] = useState<Record<string, boolean>>({});
  return (
    <>
      <PageHeader title={t.pages.countNew[0]} subtitle={t.pages.countNew[1]} />
      <FormPage
        lines={
          <div className="ds-tbl inputs">
            <table>
              <thead><tr><th>{S.ds.cols.roll}</th><th>{m.lot}</th><th>{m.found}</th><th>{S.ds.measuredLength}</th></tr></thead>
              <tbody>
                {lines.map((r) => (
                  <tr key={r.id}>
                    <td><b><Ltr>{r.id}</Ltr></b></td>
                    <td><Ltr>{r.lot}</Ltr></td>
                    <td><label className="ds-row"><input type="checkbox" className="ds-check" checked={!!found[r.id]} onChange={(e) => setFound({ ...found, [r.id]: e.target.checked })} /> لقيته</label></td>
                    <td><input className="ds-input" dir="ltr" inputMode="decimal" aria-label={S.ds.measuredLength} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        }
        summary={<span>{formatNumber(lines.length)}</span>}
        actions={
          <>
            <button type="button" className="ds-btn primary" onClick={() => { notifyOk(m.saveCount); navigate('/counts'); }}>{m.saveCount}</button>
            <button type="button" className="ds-btn" onClick={() => navigate('/counts')}>{t.cancel}</button>
          </>
        }
      />
    </>
  );
}
