import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DataTable, type Col } from '../components/data-table';
import { PageHeader } from '../components/page-header';
import { ItemPicker } from '../components/pickers';
import { S } from '../i18n';
import { useFinishedItems } from '../lib/finished';
import { formatDateTime, formatQty } from '../lib/format';
import type { ItemRow } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { usePermission } from '../lib/permissions';
import { notifyError, notifyOk } from '../lib/notify';
import { setPrice, usePriceList, type CustomerType, type PriceListRow } from '../lib/sales';

const m = () => S.fin.m;
const TYPES: CustomerType[] = ['WHOLESALE', 'RETAIL', 'CORPORATE', 'BRANCH'];

export function PricesRoute() {
  const qc = useQueryClient();
  const itemName = useItemName();
  const name = useName();
  const { data, isLoading, error } = usePriceList({});
  const canSet = usePermission('prices.set');
  const { data: items } = useFinishedItems();
  const styleColors = useMemo(() => (items?.items ?? []).filter((i) => !i.parentItemId), [items]);
  const [kind, setKind] = useState<'finished' | 'fabric'>('finished');
  const [fabric, setFabric] = useState<ItemRow | null>(null);
  const [itemId, setItemId] = useState('');
  const [customerType, setCustomerType] = useState<CustomerType>('WHOLESALE');
  const [unitPrice, setUnitPrice] = useState('');
  const [saving, setSaving] = useState(false);

  const cols: Col<PriceListRow>[] = [
    { id: 'item', header: S.ds.m.item, cell: (r) => itemName(r.item) },
    { id: 'type', header: m().customerType, cell: (r) => m()[r.customerType] },
    { id: 'price', header: S.cyc.inv.unitPrice, num: true, cell: (r) => formatQty(r.unitPrice) },
    { id: 'from', header: m().effectiveFrom, cell: (r) => formatDateTime(r.effectiveFrom) },
  ];

  const save = async () => {
    if (!itemId || !unitPrice) return;
    setSaving(true);
    try {
      await setPrice({ itemId, customerType, unitPrice });
      notifyOk(m().setPrice);
      setUnitPrice('');
      await qc.invalidateQueries({ queryKey: ['prices'] });
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title={S.fin.pages.prices[0]} subtitle={S.fin.pages.prices[1]} />
      {canSet && (
        <div className="ds-row" style={{ marginBottom: 16, alignItems: 'flex-end' }}>
          <label className="ds-fsel">
            <span>{S.cyc.inv.kind}</span>
            <select
              className="ds-input"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as typeof kind);
                setItemId('');
                setFabric(null);
              }}
            >
              <option value="finished">{S.cyc.inv.finished}</option>
              <option value="fabric">{S.cyc.inv.fabric}</option>
            </select>
          </label>
          {kind === 'finished' ? (
            <label className="ds-fsel">
              <span>{S.ds.m.item}</span>
              <select
                className="ds-input"
                value={itemId}
                onChange={(e) => setItemId(e.target.value)}
              >
                <option value="">—</option>
                {styleColors.map((i) => (
                  <option key={i.id} value={i.id}>
                    {itemName(i)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="ds-fsel" style={{ minWidth: 260 }}>
              <span>{fabric ? `${itemName(fabric)} (${fabric.code})` : S.ds.m.item}</span>
              <ItemPicker
                trackingMode="ROLL"
                onPick={(i) => {
                  setFabric(i);
                  setItemId(i.id);
                }}
              />
            </div>
          )}
          <label className="ds-fsel">
            <span>{m().customerType}</span>
            <select
              className="ds-input"
              value={customerType}
              onChange={(e) => setCustomerType(e.target.value as CustomerType)}
            >
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {m()[t]}
                </option>
              ))}
            </select>
          </label>
          <label className="ds-fsel">
            <span>
              {fabric ? `${S.cyc.inv.unitPrice} (${name(fabric.base.stockUnit)})` : m().unitPrice}
            </span>
            <input
              className="ds-input"
              style={{ width: 100 }}
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="ds-btn primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {m().setPrice}
          </button>
        </div>
      )}
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
      />
    </>
  );
}
