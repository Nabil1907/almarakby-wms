import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { InfoGrid } from '../components/info-grid';
import { ItemCell } from '../components/item-cell';
import { PageHeader } from '../components/page-header';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import { ownerLabel } from '../lib/item-owner';
import { formatDateTime, formatNumber, formatQty } from '../lib/format';
import { useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import {
  priceReceipt,
  usePricingReceipts,
  type PricingLine,
  type PricingReceipt,
} from '../lib/pricing';
import { itemKind, useRefName } from '../lib/stock';

const m = () => S.ds.m;
const PRICE = /^\d{1,11}(\.\d{1,2})?$/;
const money = (n: number) =>
  formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const costOf = (l: PricingLine, price: string) =>
  Math.round((Number(price) / Number(l.purchaseFactor)) * 100) / 100;

/** تسعير الاستلامات: receipts whose goods have no cost yet, and the ones already priced. */
export function PricingRoute() {
  const name = useName();
  const [state, setState] = useState<'waiting' | 'priced'>('waiting');
  const [open, setOpen] = useState<PricingReceipt | null>(null);
  const { data, isLoading, error } = usePricingReceipts({ state });
  const cols: Col<PricingReceipt>[] = [
    {
      id: 'no',
      header: S.ds.cols.doc,
      cell: (r) => (
        <b>
          <Ltr>{r.docNo}</Ltr>
        </b>
      ),
    },
    {
      id: 'at',
      header: S.ds.cols.date,
      sortValue: (r) => r.createdAt,
      cell: (r) => formatDateTime(r.createdAt),
    },
    { id: 'factory', header: m().factory, cell: (r) => name(r.factory) },
    { id: 'sup', header: S.ds.cols.supplier, cell: (r) => name(r.supplier) },
    { id: 'inv', header: S.ds.cols.invoice, cell: (r) => <Ltr>{r.supplierInvoiceNo ?? ''}</Ltr> },
    { id: 'wh', header: S.ds.cols.warehouse, cell: (r) => name(r.warehouse) },
  ];
  return (
    <>
      <PageHeader title={S.ds.pages.pricing[0]} subtitle={S.ds.pages.pricing[1]} />
      <div className="ds-tabs" role="tablist">
        {(['waiting', 'priced'] as const).map((x) => (
          <button
            key={x}
            type="button"
            role="tab"
            aria-selected={state === x}
            className={state === x ? 'on' : ''}
            onClick={() => setState(x)}
          >
            {x === 'waiting' ? m().awaitingPrice : m().priced}
          </button>
        ))}
      </div>
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onOpen={setOpen}
      />
      {open && <PricingDrawer key={open.id} receipt={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PricingDrawer({ receipt, onClose }: { receipt: PricingReceipt; onClose: () => void }) {
  const qc = useQueryClient();
  const name = useName();
  const refName = useRefName();
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(receipt.lines.map((l) => [l.item.id, l.unitPricePurchaseUnit ?? ''])),
  );
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const valid = (l: PricingLine) =>
    PRICE.test(prices[l.item.id]) && costOf(l, prices[l.item.id]) > 0;
  const ready = receipt.lines.length > 0 && receipt.lines.every(valid);
  const total = receipt.lines.reduce(
    (a, l) => a + (valid(l) ? Number(prices[l.item.id]) * Number(l.qtyPurchaseUnit) : 0),
    0,
  );

  const save = async () => {
    setSaving(true);
    try {
      await priceReceipt(
        receipt.id,
        receipt.lines.map((l) => ({
          itemId: l.item.id,
          unitPricePurchaseUnit: prices[l.item.id],
        })),
      );
      notifyOk(m().savePricing);
      await Promise.all(['pricing', 'stk'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onClose();
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
      setConfirming(false);
    }
  };

  return (
    <>
      <SideDrawer
        wide
        open
        onClose={onClose}
        title={receipt.docNo ?? ''}
        chip={
          <StatusChip
            tone={receipt.pricedAt ? 'ok' : 'tape'}
            label={receipt.pricedAt ? m().priced : m().awaitingPrice}
          />
        }
        footer={
          <button
            type="button"
            className="ds-btn primary"
            disabled={!ready || saving}
            onClick={() => setConfirming(true)}
          >
            {m().savePricing}
          </button>
        }
      >
        <InfoGrid
          items={[
            { label: m().supplier, value: name(receipt.supplier) },
            { label: m().invoice, value: <Ltr>{receipt.supplierInvoiceNo ?? ''}</Ltr> },
            { label: m().factory, value: name(receipt.factory) },
            { label: m().warehouse, value: name(receipt.warehouse) },
          ]}
        />
        <p className="ds-muted ds-small">{m().pricingInEgp}</p>
        <div className="ds-tbl short" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>{m().item}</th>
                <th className="num">{S.ds.cols.qty}</th>
                <th>{m().purchasePrice}</th>
                <th className="num">{m().unitCost}</th>
              </tr>
            </thead>
            <tbody>
              {receipt.lines.map((l) => (
                <tr key={l.item.id}>
                  <td>
                    <ItemCell
                      name={refName(l.item)}
                      code={l.item.code}
                      owner={ownerLabel(l.item)}
                      hex={l.item.colorHex ?? '#8a93a3'}
                      kind={itemKind(l.item.category.code)}
                    />
                  </td>
                  <td className="num">
                    <Ltr>{formatQty(l.qtyPurchaseUnit)}</Ltr> <small>{name(l.purchaseUnit)}</small>
                  </td>
                  <td>
                    <input
                      className="ds-input"
                      inputMode="decimal"
                      dir="ltr"
                      style={{ width: 110 }}
                      aria-label={`${m().purchasePrice}: ${refName(l.item)}`}
                      value={prices[l.item.id]}
                      onChange={(e) =>
                        setPrices((p) => ({ ...p, [l.item.id]: e.target.value.trim() }))
                      }
                    />
                  </td>
                  <td className="num">
                    {valid(l) ? (
                      <>
                        <Ltr>{money(costOf(l, prices[l.item.id]))}</Ltr>{' '}
                        <small>/ {name(l.stockUnit)}</small>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {ready && (
          <p>
            {m().receiptTotal}: <b>{S.stk.egp(money(total))}</b>
          </p>
        )}
      </SideDrawer>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={m().savePricing}
        message={m().confirmPricing(receipt.docNo ?? '', S.stk.egp(money(total)))}
        confirmLabel={m().savePricing}
        danger={false}
        onConfirm={save}
      />
    </>
  );
}
