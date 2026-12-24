import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { ItemCell } from '../components/item-cell';
import { PageHeader } from '../components/page-header';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import { ownerLabel } from '../lib/item-owner';
import { formatDateTime, formatNumber, formatQty } from '../lib/format';
import { useName } from '../lib/name';
import { useOpenDoc } from '../lib/open-doc';
import { notifyError, notifyOk } from '../lib/notify';
import {
  previewCosts,
  priceReceipt,
  useDayRates,
  usePricingReceipts,
  type PricingLine,
  type PricingReceipt,
  type SpreadMethod,
} from '../lib/pricing';
import { usePermission } from '../lib/permissions';
import { itemKind, useRefName } from '../lib/stock';

const m = () => S.ds.m;
const PRICE = /^\d{1,11}(\.\d{1,2})?$/;
const money = (n: number) =>
  formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const RATE = /^\d{1,8}(\.\d{1,6})?$/;
const BASE = 'EGP';

/** تسعير الاستلامات: receipts whose goods have no cost yet, and the ones already priced. */
export function PricingRoute() {
  const name = useName();
  const f = useUrlFilters();
  const state = f.get('tab') === 'priced' ? 'priced' : 'waiting';
  const { data, isLoading, error } = usePricingReceipts({ state });
  const [openId, setOpenId] = useOpenDoc();
  const open = data?.items.find((r) => r.id === openId);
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
            onClick={() => f.set('tab', x === 'priced' ? x : '')}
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
        onOpen={(r) => setOpenId(r.id)}
      />
      {open && <PricingDrawer key={open.id} receipt={open} onClose={() => setOpenId(null)} />}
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
  const canLand = usePermission('receipts.landed_cost', { factoryId: receipt.factoryId });
  const { data: rates } = useDayRates(receipt.id);
  const [currency, setCurrency] = useState(receipt.currencyCode);
  /** null until typed: then the saved rate, or the one of the day the goods came. */
  const [typedRate, setTypedRate] = useState<string | null>(null);
  const [shipping, setShipping] = useState(receipt.landed?.shippingEgp ?? '');
  const [customs, setCustoms] = useState(receipt.landed?.customsEgp ?? '');
  const [method, setMethod] = useState<SpreadMethod>(receipt.landed?.method ?? 'BY_VALUE');
  const foreign = currency !== BASE;
  const savedRate = currency === receipt.currencyCode ? receipt.exchangeRate : null;
  const rate = !foreign
    ? '1'
    : (typedRate ?? savedRate ?? rates?.find((r) => r.code === currency)?.exchangeRate ?? '');
  const rateOk = RATE.test(rate) && Number(rate) > 0;
  // Metres and buttons cannot share a cost by quantity.
  const oneUnit = new Set(receipt.lines.map((l) => name(l.stockUnit))).size === 1;
  const landedTotal = Number(shipping || 0) + Number(customs || 0);
  const landedOk = [shipping, customs].every((x) => x === '' || PRICE.test(x));
  const priced = (l: PricingLine) =>
    PRICE.test(prices[l.item.id]) &&
    rateOk &&
    Math.round(((Number(prices[l.item.id]) * Number(rate)) / Number(l.purchaseFactor)) * 100) > 0;
  const allPriced = receipt.lines.length > 0 && receipt.lines.every(priced);
  const ready = allPriced && landedOk;
  const costs = previewCosts(
    receipt.lines.map((l) => ({
      price: priced(l) ? Number(prices[l.item.id]) : 0,
      factor: Number(l.purchaseFactor),
      qty: Number(l.qty),
    })),
    rateOk ? Number(rate) : 0,
    // Until every item has a price, nobody can say what its share is.
    { total: allPriced && landedOk ? landedTotal : 0, method },
  );
  const goods = receipt.lines.reduce(
    (a, l) => a + (priced(l) ? Number(prices[l.item.id]) * Number(l.qtyPurchaseUnit) : 0),
    0,
  );
  const goodsEgp = goods * (rateOk ? Number(rate) : 0);
  const total = goodsEgp + landedTotal;

  const save = async () => {
    setSaving(true);
    try {
      await priceReceipt(receipt.id, {
        currencyCode: currency,
        ...(foreign ? { exchangeRate: rate } : {}),
        // Nothing entered and nothing saved before: there is no shipping to record.
        ...(canLand && (receipt.landed || landedTotal > 0)
          ? { landed: { shippingEgp: shipping || '0', customsEgp: customs || '0', method } }
          : {}),
        lines: receipt.lines.map((l) => ({
          itemId: l.item.id,
          unitPricePurchaseUnit: prices[l.item.id],
        })),
      });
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
        <div className="ds-row wrap" style={{ marginTop: 12 }}>
          <label className="ds-fsel">
            <span>{m().invoiceCurrency}</span>
            <select
              className="ds-input"
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value);
                setTypedRate(null);
              }}
            >
              {(rates ?? []).map((r) => (
                <option key={r.code} value={r.code}>
                  {name(r)}
                </option>
              ))}
              {!rates?.some((r) => r.code === currency) && (
                <option value={currency}>{currency}</option>
              )}
            </select>
          </label>
          {foreign && (
            <label className="ds-fsel">
              <span>{m().dayRate}</span>
              <input
                className="ds-input"
                inputMode="decimal"
                dir="ltr"
                style={{ width: 110 }}
                value={rate}
                onChange={(e) => setTypedRate(e.target.value.trim())}
              />
            </label>
          )}
        </div>
        {foreign && <p className="ds-muted ds-small">{m().dayRateHint}</p>}
        <div className="ds-tbl short" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>{m().item}</th>
                <th className="num">{S.ds.cols.qty}</th>
                <th>
                  {m().purchasePrice} <small>({currency})</small>
                </th>
                <th className="num">
                  {m().unitCost} <small>({BASE})</small>
                </th>
              </tr>
            </thead>
            <tbody>
              {receipt.lines.map((l, i) => (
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
                    {priced(l) ? (
                      <>
                        <Ltr>{money(costs[i])}</Ltr> <small>/ {name(l.stockUnit)}</small>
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
        {(canLand || receipt.landed) && (
          <>
            <h3>{m().landedTitle}</h3>
            <div className="ds-row wrap">
              {(
                [
                  [m().shippingEgp, shipping, setShipping],
                  [m().customsEgp, customs, setCustoms],
                ] as const
              ).map(([label, value, set]) => (
                <label key={label} className="ds-fsel">
                  <span>{label}</span>
                  <input
                    className="ds-input"
                    inputMode="decimal"
                    dir="ltr"
                    style={{ width: 130 }}
                    disabled={!canLand}
                    value={value}
                    onChange={(e) => set(e.target.value.trim())}
                  />
                </label>
              ))}
              <label className="ds-fsel">
                <span>{m().spreadBy}</span>
                <select
                  className="ds-input"
                  disabled={!canLand || !oneUnit}
                  value={method}
                  onChange={(e) => setMethod(e.target.value as SpreadMethod)}
                >
                  <option value="BY_VALUE">{m().byValue}</option>
                  <option value="BY_QTY">{m().byQty}</option>
                </select>
              </label>
            </div>
            <p className="ds-muted ds-small">{m().landedHint}</p>
          </>
        )}
        {ready && (
          <p>
            {foreign && (
              <>
                {m().goodsTotal}:{' '}
                <b>
                  <Ltr>
                    {money(goods)} {currency}
                  </Ltr>
                </b>{' '}
                = {S.stk.egp(money(goodsEgp))}
                <br />
              </>
            )}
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
