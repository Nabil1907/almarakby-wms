import { IconX } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Field, FormPage } from '../components/form-page';
import { ItemCell } from '../components/item-cell';
import { ItemPickerPanel, type PickerItem } from '../components/item-picker-panel';
import { PageHeader } from '../components/page-header';
import { PartyPicker, WarehousePicker } from '../components/pickers';
import { QtyInput } from '../components/qty-input';
import { NewCartela, NewItem } from '../components/receipt-new-item';
import { measuredOf, RollInputTable, type RollRow } from '../components/roll-input-table';
import { S } from '../i18n';
import { formatNumber } from '../lib/format';
import { useFabricOrders } from '../lib/fabric';
import { joinList } from '../lib/lang';
import { useTree } from '../lib/master-data';
import { ownerLabel } from '../lib/item-owner';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import {
  createReceipt,
  submitReceipt,
  updateReceipt,
  useReceipt,
  useReceiptPickerItems,
  type ReceiptLineInput,
} from '../lib/receipts';
import { itemKind } from '../lib/stock';
import type { ItemRow } from '../lib/master-data';

const m = () => S.ds.m;

interface FormLine {
  item: ItemRow;
  rolls: RollRow[];
  qtyInvoiced: string;
  qtyActual: string;
}

const toFormLine = (
  item: ItemRow,
  existing?: {
    rolls: {
      lot: string | null;
      supplierLength: string | null;
      actualLength: string | null;
      weightKg?: string | null;
    }[];
    qtyInvoicedPurchaseUnit: string | null;
    qtyActualPurchaseUnit: string | null;
  },
): FormLine => ({
  item,
  rolls: existing?.rolls.length
    ? existing.rolls.map((r) => ({
        lot: r.lot ?? '',
        supplierLength: r.supplierLength ?? '',
        // A weighed roll stays weighed: its length is worked out again when it is saved.
        measured: r.weightKg ? '' : (r.actualLength ?? ''),
        weight: r.weightKg ?? '',
      }))
    : [{ lot: '', supplierLength: '', measured: '' }],
  qtyInvoiced: existing?.qtyInvoicedPurchaseUnit ?? '',
  qtyActual: existing?.qtyActualPurchaseUnit ?? '',
});

/** New/edit receipt: warehouse + supplier/customer header, item lines (rolls or quantities), the item picker. */
export function ReceiptFormRoute() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { id } = useParams();
  const itemName = useItemName();
  const name = useName();
  const { data: existing } = useReceipt(id);
  const { data: tree } = useTree('true');

  const [warehouseId, setWarehouseId] = useState(existing?.warehouseId ?? '');
  const [partyId, setPartyId] = useState(existing?.supplierId ?? existing?.customerId ?? '');
  const [orderId, setOrderId] = useState(existing?.customerFabricOrderId ?? '');
  const [invoiceNo, setInvoiceNo] = useState(existing?.supplierInvoiceNo ?? '');
  const [containerNo, setContainerNo] = useState(existing?.containerNo ?? '');
  const [paperNo, setPaperNo] = useState(existing?.paperSerialNo ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [lines, setLines] = useState<FormLine[]>(
    existing ? existing.lines.map((l) => toFormLine(l.item, l)) : [],
  );
  const [loaded, setLoaded] = useState(!id);
  if (existing && !loaded) {
    setWarehouseId(existing.warehouseId);
    setPartyId(existing.supplierId ?? existing.customerId ?? '');
    setOrderId(existing.customerFabricOrderId ?? '');
    setInvoiceNo(existing.supplierInvoiceNo ?? '');
    setContainerNo(existing.containerNo ?? '');
    setPaperNo(existing.paperSerialNo ?? '');
    setNotes(existing.notes ?? '');
    setLines(existing.lines.map((l) => toFormLine(l.item, l)));
    setLoaded(true);
  }

  const warehouse = (tree?.factories ?? [])
    .flatMap((f) => f.warehouses)
    .find((w) => w.id === warehouseId);
  const isCustomerMaterial = warehouse?.kind === 'CUSTOMER_MATERIAL';
  const { data: orders } = useFabricOrders(
    { factoryId: warehouse?.factoryId, customerId: partyId, status: 'OPEN' },
    isCustomerMaterial && !!partyId,
  );
  const { data: itemPage } = useReceiptPickerItems(warehouse?.kind);
  const pickerItems: PickerItem[] = useMemo(
    () =>
      (itemPage?.items ?? [])
        // Customers' own fabric lives in its own store, and only its owner sends it.
        .filter((i) => !i.customerId || (isCustomerMaterial && i.customerId === partyId))
        .map((i) => ({
          code: i.code,
          name: itemName(i),
          aka: i.cartelas?.map((c) => c.code),
          hex: i.colorHex ?? '#8a93a3',
          kind: itemKind(i.base.category.code),
        })),
    [itemPage, itemName, isCustomerMaterial, partyId],
  );
  const addedCodes = lines.map((l) => l.item.code);

  const canAddItems = usePermission('items.add');
  const [adding, setAdding] = useState<'cartela' | 'item' | null>(null);
  const putItem = (item: ItemRow) =>
    setLines((ls) => (ls.some((l) => l.item.id === item.id) ? ls : [...ls, toFormLine(item)]));
  const addItem = (code: string) => {
    const item = (itemPage?.items ?? []).find((i) => i.code === code);
    if (item) putItem(item);
  };
  const removeItem = (code: string) => setLines(lines.filter((l) => l.item.code !== code));
  const setLine = (code: string, patch: Partial<FormLine>) =>
    setLines(lines.map((l) => (l.item.code === code ? { ...l, ...patch } : l)));

  const toDto = () => ({
    factoryId: warehouse?.factoryId ?? '',
    warehouseId,
    supplierId: isCustomerMaterial ? null : partyId || null,
    customerId: isCustomerMaterial ? partyId || null : null,
    customerFabricOrderId: isCustomerMaterial ? orderId || null : null,
    supplierInvoiceNo: invoiceNo || null,
    containerNo: containerNo || null,
    paperSerialNo: paperNo.trim() || null,
    notes: notes || null,
    lines: lines.map<ReceiptLineInput>((l) =>
      l.item.base.category.trackingMode === 'ROLL'
        ? {
            itemId: l.item.id,
            rolls: l.rolls
              .filter((r) => measuredOf(r) !== '' || r.weight?.trim())
              .map((r) => ({
                lot: r.lot || null,
                supplierLength: r.supplierLength || null,
                ...(r.weight?.trim()
                  ? { weightKg: r.weight.trim() }
                  : { actualLength: measuredOf(r) }),
              })),
          }
        : {
            itemId: l.item.id,
            qtyInvoicedPurchaseUnit: l.qtyInvoiced,
            qtyActualPurchaseUnit: l.qtyActual,
          },
    ),
  });

  const save = async (submitting = false) => {
    try {
      const saved = existing
        ? await updateReceipt(existing.id, toDto())
        : await createReceipt(toDto());
      if (!submitting) notifyOk(S.fab.m.saved);
      await qc.invalidateQueries({ queryKey: ['receipts'] });
      navigate(`/receipts/${saved.id}/edit`, { replace: true });
      return saved;
    } catch (e) {
      notifyError(e);
      return null;
    }
  };
  const invoiceLabel = isCustomerMaterial ? m().customerRefNo : m().supplierInvoiceNo;
  // Checked before anything is saved, so that a missing number does not leave a draft behind.
  const missing = [
    !partyId && (isCustomerMaterial ? m().customer : m().supplier),
    isCustomerMaterial && !invoiceNo.trim() && invoiceLabel,
  ].filter((x): x is string => !!x);
  const [tried, setTried] = useState(false);
  const saveAndSubmit = async () => {
    setTried(true);
    if (missing.length > 0) return;
    const saved = await save(true);
    if (!saved) return;
    try {
      await submitReceipt(saved.id);
      notifyOk(m().saveReceipt);
      await qc.invalidateQueries({ queryKey: ['receipts'] });
      navigate('/receipts');
    } catch (e) {
      notifyError(e);
    }
  };

  const rollCount = lines.reduce(
    (a, l) => a + (l.item.base.category.trackingMode === 'ROLL' ? l.rolls.length : 0),
    0,
  );

  return (
    <>
      <PageHeader title={S.ds.pages.receiptNew[0]} subtitle={S.ds.pages.receiptNew[1]} />
      <FormPage
        header={
          <>
            <div className="ds-three">
              <WarehousePicker
                label={m().warehouse}
                kind={['FABRIC', 'LINING', 'ACCESSORY', 'CUSTOMER_MATERIAL']}
                value={warehouseId}
                onChange={setWarehouseId}
              />
              <PartyPicker
                type={isCustomerMaterial ? 'customer' : 'supplier'}
                label={isCustomerMaterial ? m().customer : m().supplier}
                value={partyId}
                onChange={(id) => {
                  setPartyId(id);
                  setOrderId('');
                }}
              />
              <Field
                label={isCustomerMaterial ? invoiceLabel : `${invoiceLabel} (${S.fab.m.optional})`}
                required={isCustomerMaterial}
              >
                <input
                  className="ds-input"
                  dir="ltr"
                  required={isCustomerMaterial}
                  value={invoiceNo}
                  onChange={(e) => setInvoiceNo(e.target.value)}
                />
              </Field>
            </div>
            {isCustomerMaterial && (orders?.items.length ?? 0) > 0 && (
              <Field label={`${S.fab.m.order} (${S.fab.m.optional})`}>
                <select
                  className="ds-input"
                  value={orderId}
                  onChange={(e) => setOrderId(e.target.value)}
                >
                  <option value="" />
                  {orders!.items.map((o) => (
                    <option key={o.id} value={o.id}>
                      {[o.displayNo, o.model].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="ds-three">
              <Field label={S.ds.m.paperSerialNo}>
                <input
                  className="ds-input"
                  dir="ltr"
                  value={paperNo}
                  onChange={(e) => setPaperNo(e.target.value)}
                />
              </Field>
              <Field label={S.ds.m.containerNo}>
                <input
                  className="ds-input"
                  dir="ltr"
                  value={containerNo}
                  onChange={(e) => setContainerNo(e.target.value)}
                />
              </Field>
              <Field label={S.ds.m.note}>
                <input
                  className="ds-input"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </Field>
            </div>
          </>
        }
        lines={
          <>
            {lines.map((l) => (
              <div className="ds-fline" key={l.item.code}>
                <div className="ds-flh">
                  <ItemCell
                    name={itemName(l.item)}
                    code={l.item.code}
                    owner={ownerLabel(l.item)}
                    hex={l.item.colorHex ?? '#8a93a3'}
                    kind={itemKind(l.item.base.category.code)}
                  />
                  <button
                    type="button"
                    className="ds-x"
                    aria-label={S.common.remove}
                    onClick={() => removeItem(l.item.code)}
                  >
                    <IconX size={16} />
                  </button>
                </div>
                {l.item.base.category.trackingMode === 'ROLL' ? (
                  <>
                    <RollInputTable
                      rows={l.rolls}
                      onChange={(rolls) => setLine(l.item.code, { rolls })}
                      unit={name(l.item.base.stockUnit)}
                    />
                    <small className="ds-muted">{S.cart.measureHint}</small>
                  </>
                ) : (
                  <div className="ds-two">
                    <QtyInput
                      label={`${m().invoice} (${name(l.item.base.purchaseUnit)})`}
                      unit={name(l.item.base.purchaseUnit)}
                      stockUnit={name(l.item.base.stockUnit)}
                      factor={l.item.base.purchaseFactor}
                      value={l.qtyInvoiced}
                      onChange={(v) => setLine(l.item.code, { qtyInvoiced: v })}
                    />
                    <QtyInput
                      label={`${m().actual} (${name(l.item.base.purchaseUnit)})`}
                      unit={name(l.item.base.purchaseUnit)}
                      stockUnit={name(l.item.base.stockUnit)}
                      factor={l.item.base.purchaseFactor}
                      value={l.qtyActual}
                      onChange={(v) => setLine(l.item.code, { qtyActual: v })}
                    />
                  </div>
                )}
              </div>
            ))}
          </>
        }
        picker={
          warehouseId ? (
            <>
              {canAddItems && (
                <div className="ds-row wrap" style={{ marginBottom: 10 }}>
                  {['FABRIC', 'CUSTOMER_MATERIAL'].includes(warehouse?.kind ?? '') && (
                    <button
                      type="button"
                      className="ds-btn sm primary"
                      // A customer's card belongs to that customer.
                      disabled={isCustomerMaterial && !partyId}
                      onClick={() => setAdding('cartela')}
                    >
                      {`+ ${S.cart.newCard}`}
                    </button>
                  )}
                  <button type="button" className="ds-btn sm" onClick={() => setAdding('item')}>
                    {`+ ${S.cart.newItem}`}
                  </button>
                </div>
              )}
              <ItemPickerPanel items={pickerItems} added={addedCodes} onAdd={addItem} />
            </>
          ) : undefined
        }
        summary={
          <span>
            {formatNumber(lines.length)} · {formatNumber(rollCount)}
            {tried && missing.length > 0 && (
              <span role="alert" className="ds-warnline" style={{ marginInlineStart: 12 }}>
                {S.fin.m.missing(joinList(missing))}
              </span>
            )}
          </span>
        }
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={!warehouseId || lines.length === 0}
              onClick={() => void saveAndSubmit()}
            >
              {m().saveReceipt}
            </button>
            <button
              type="button"
              className="ds-btn"
              disabled={!warehouseId}
              onClick={() => void save()}
            >
              {S.common.save}
            </button>
            <button type="button" className="ds-btn ghost" onClick={() => navigate('/receipts')}>
              {S.ds.cancel}
            </button>
          </>
        }
      />
      {adding === 'cartela' && (
        <NewCartela
          customerId={isCustomerMaterial ? partyId || null : null}
          onPick={putItem}
          onClose={() => setAdding(null)}
        />
      )}
      {adding === 'item' && (
        <NewItem
          trackingMode={warehouse?.kind === 'ACCESSORY' ? 'QUANTITY' : 'ROLL'}
          onPick={putItem}
          onClose={() => setAdding(null)}
        />
      )}
    </>
  );
}
