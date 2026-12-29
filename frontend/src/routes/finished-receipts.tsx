import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Can } from '../components/can';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { ItemCell } from '../components/item-cell';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { PrintButton } from '../components/print-button';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import {
  createFinishedReceipt,
  reverseFinishedReceipt,
  useFinishedItems,
  useFinishedReceipt,
  useFinishedReceipts,
  useSeriesList,
  type FinishedReceiptRow,
} from '../lib/finished';
import { formatDateTime, formatQty } from '../lib/format';
import { useOpenDoc } from '../lib/open-doc';
import { joinList } from '../lib/lang';
import { useTree } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import { CountDialog } from './production/count-dialog';
import { WaitingSuits } from './production/waiting-suits';

const m = () => S.fin.m;
/** `count:<hand-over>` asks to count the suits that production handed over. */
const COUNT = 'count:';

export function FinishedReceiptsRoute() {
  const f = useUrlFilters();
  const name = useName();
  const { data: tree } = useTree('true');
  const [open, setOpen] = useOpenDoc();
  const [creating, setCreating] = useState(false);
  const page = Number(f.get('page') || 1);
  const { data, isLoading, error } = useFinishedReceipts({
    factoryId: f.get('factoryId'),
    seriesId: f.get('seriesId'),
    page,
  });
  const rows = data?.items ?? [];
  const factories = tree?.factories ?? [];

  const cols: Col<FinishedReceiptRow>[] = [
    {
      id: 'no',
      header: S.ds.cols.doc,
      cell: (r) => (
        <b>
          <Ltr>{r.docNo ?? '—'}</Ltr>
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
    { id: 'series', header: m().series, cell: (r) => <Ltr>{r.series?.displayNo ?? ''}</Ltr> },
    { id: 'customer', header: m().customer, cell: (r) => name(r.series?.customer) || '—' },
    { id: 'wh', header: S.ds.cols.warehouse, cell: (r) => name(r.warehouse) },
    {
      id: 'st',
      header: S.ds.cols.status,
      cell: (r) => <StatusChip type="FINISHED_RECEIPT" status={r.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={S.fin.pages.finishedReceipts[0]}
        subtitle={S.fin.pages.finishedReceipts[1]}
        actions={
          <Can perm="finished.receive">
            <button type="button" className="ds-btn primary" onClick={() => setCreating(true)}>
              {m().newFinishedReceipt}
            </button>
          </Can>
        }
      />
      <WaitingSuits onCount={(id) => setOpen(`${COUNT}${id}`)} />
      <FilterToolbar
        searchKey={null}
        filters={[
          {
            key: 'factoryId',
            label: m().factory,
            allLabel: S.ds.all,
            options: factories.map((f2) => ({ value: f2.id, label: name(f2) })),
          },
        ]}
      />
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onOpen={(r) => setOpen(r.id)}
      />
      {open?.startsWith(COUNT) && (
        <CountDialog id={open.slice(COUNT.length)} onDone={setOpen} onClose={() => setOpen(null)} />
      )}
      {open && !open.startsWith(COUNT) && (
        <FinishedReceiptDrawer id={open} onClose={() => setOpen(null)} />
      )}
      {creating && <NewFinishedReceipt onClose={() => setCreating(false)} />}
    </>
  );
}

function FinishedReceiptDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const name = useName();
  const itemName = useItemName();
  const qc = useQueryClient();
  const { data: doc, error } = useFinishedReceipt(id);
  const mayReverse = usePermission(
    'finished.reverse',
    doc ? { factoryId: doc.factoryId, warehouseId: doc.warehouseId } : undefined,
  );
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const reverse = useMutation({
    mutationFn: () => reverseFinishedReceipt(id, reason.trim()),
    onSuccess: async () => {
      notifyOk(S.cyc.reversed);
      await Promise.all(
        [['finished-receipts'], ['series'], ['stk']].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
    },
  });
  if (!doc) return <DrawerPending onClose={onClose} error={error} />;
  return (
    <SideDrawer
      wide
      open
      onClose={onClose}
      title={doc.docNo ?? ''}
      chip={<StatusChip type="FINISHED_RECEIPT" status={doc.status} />}
      footer={
        <>
          <PrintButton
            path={`/finished/receipts/${id}/pdf`}
            fileName={doc.docNo ?? id}
            perms={['finished.receive']}
          />
          {doc.status === 'POSTED' && mayReverse && (
            <button type="button" className="ds-btn danger" onClick={() => setReversing(true)}>
              {S.cyc.reverseReceipt}
            </button>
          )}
        </>
      }
    >
      <InfoGrid
        items={[
          { label: m().factory, value: name(doc.factory) },
          { label: S.ds.cols.warehouse, value: name(doc.warehouse) },
          { label: m().series, value: <Ltr>{doc.series?.displayNo ?? ''}</Ltr> },
          ...(doc.series?.customer
            ? [{ label: m().customer, value: name(doc.series.customer) }]
            : []),
          { label: S.ds.cols.date, value: formatDateTime(doc.createdAt) },
          { label: S.ds.m.receivedBy, value: name(doc.createdBy) },
        ]}
      />
      {doc.lines.map((l) => (
        <div
          key={l.id}
          className="ds-row"
          style={{ marginTop: 6, justifyContent: 'space-between' }}
        >
          <ItemCell name={itemName(l.item)} code={l.item.code} hex={l.item.colorHex ?? '#8a93a3'} />
          <b>{formatQty(l.qtyActual)}</b>
        </div>
      ))}
      <ConfirmDialog
        open={reversing}
        onClose={() => setReversing(false)}
        title={S.cyc.reverseReceipt}
        message={
          <>
            {S.cyc.reverseReceiptWhy}
            <textarea
              className="ds-input"
              rows={3}
              aria-label={m().reason}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </>
        }
        confirmLabel={S.cyc.reverseReceipt}
        ready={reason.trim().length >= 3}
        onConfirm={() => reverse.mutate()}
      />
    </SideDrawer>
  );
}

function NewFinishedReceipt({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const name = useName();
  const itemName = useItemName();
  const { data: tree } = useTree('true');
  const { data: items } = useFinishedItems();
  const [factoryId, setFactoryId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [seriesId, setSeriesId] = useState('');
  const [styleColorId, setStyleColorId] = useState('');
  const [qtyBySize, setQtyBySize] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const { data: seriesList } = useSeriesList({ factoryId, status: 'open' });

  const finishedStores = (id: string) =>
    ((tree?.factories ?? []).find((f) => f.id === id)?.warehouses ?? []).filter(
      (w) => w.kind === 'FINISHED',
    );
  const warehouses = finishedStores(factoryId);
  const styleColors = useMemo(() => (items?.items ?? []).filter((i) => !i.parentItemId), [items]);
  const sizes = useMemo(
    () => (items?.items ?? []).filter((i) => i.parentItemId === styleColorId),
    [items, styleColorId],
  );

  const lines = sizes
    .filter((s) => Number(qtyBySize[s.id] || 0) > 0)
    .map((s) => ({ itemId: s.id, qty: qtyBySize[s.id] }));
  const missing = [
    !factoryId && m().factory,
    !warehouseId && S.ds.cols.warehouse,
    !seriesId && m().series,
    !styleColorId && m().styleColor,
    lines.length === 0 && m().sizeQty,
  ].filter((x): x is string => !!x);

  const save = async () => {
    setTried(true);
    if (missing.length > 0) return;
    setSaving(true);
    try {
      await createFinishedReceipt({ factoryId, warehouseId, seriesId, lines });
      notifyOk(S.common.save);
      await qc.invalidateQueries({ queryKey: ['finished-receipts'] });
      onClose();
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SideDrawer
      wide
      open
      onClose={onClose}
      title={S.fin.pages.finishedReceipts[0]}
      footer={
        <>
          {tried && missing.length > 0 && (
            <span role="alert" className="ds-warnline">
              {m().missing(joinList(missing))}
            </span>
          )}
          <button
            type="button"
            className="ds-btn primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {S.common.save}
          </button>
        </>
      }
    >
      <div className="ds-form">
        <label className="ds-fsel">
          <span>{m().factory}</span>
          <select
            className="ds-input"
            value={factoryId}
            onChange={(e) => {
              const id = e.target.value;
              const stores = finishedStores(id);
              setFactoryId(id);
              // The only finished-goods store of the factory needs no second click.
              setWarehouseId(stores.length === 1 ? stores[0].id : '');
              setSeriesId('');
            }}
          >
            <option value="">—</option>
            {(tree?.factories ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {name(f)}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-fsel">
          <span>{S.ds.cols.warehouse}</span>
          <select
            className="ds-input"
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            disabled={!factoryId}
          >
            <option value="">—</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {name(w)}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-fsel">
          <span>{m().series}</span>
          <select
            className="ds-input"
            value={seriesId}
            onChange={(e) => setSeriesId(e.target.value)}
            disabled={!factoryId}
          >
            <option value="">—</option>
            {(seriesList ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayNo}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-fsel">
          <span>{m().styleColor}</span>
          <select
            className="ds-input"
            value={styleColorId}
            onChange={(e) => {
              setStyleColorId(e.target.value);
              setQtyBySize({});
            }}
          >
            <option value="">—</option>
            {styleColors.map((i) => (
              <option key={i.id} value={i.id}>
                {itemName(i)} ({i.code})
              </option>
            ))}
          </select>
        </label>
        {sizes.length > 0 && (
          <div className="ds-tbl short" style={{ marginTop: 10 }}>
            <table>
              <thead>
                <tr>
                  <th>{m().size}</th>
                  <th className="num">{S.ds.m.qty}</th>
                </tr>
              </thead>
              <tbody>
                {sizes.map((s) => (
                  <tr key={s.id}>
                    <td>{s.size}</td>
                    <td className="num">
                      <input
                        className="ds-input"
                        style={{ width: 90 }}
                        inputMode="numeric"
                        aria-label={`${S.ds.m.qty} ${s.size}`}
                        value={qtyBySize[s.id] ?? ''}
                        onChange={(e) => setQtyBySize((q) => ({ ...q, [s.id]: e.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </SideDrawer>
  );
}
