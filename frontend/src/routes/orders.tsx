import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
import { reverseFinishedIssue, useFinishedItems } from '../lib/finished';
import { useOpenDoc } from '../lib/open-doc';
import { formatDateTime } from '../lib/format';
import { useCustomers } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import {
  cancelOrder,
  closeOrder,
  createOrder,
  useOrder,
  useOrders,
  type OrderLineInput,
  type OrderRow,
  type OrderUnit,
} from '../lib/sales';

import { ORDER_TONE } from '../lib/statuses';

const m = () => S.fin.m;

export function OrdersRoute() {
  const f = useUrlFilters();
  const name = useName();
  const navigate = useNavigate();
  const { data: customers } = useCustomers();
  // `/orders?new=1`: the dashboard's button opens the form right away.
  const [open, setOpen] = useOpenDoc(f.get('new') ? 'new' : null);
  const page = Number(f.get('page') || 1);
  const { data, isLoading, error } = useOrders({
    customerId: f.get('customerId'),
    status: f.get('status'),
    page,
  });
  const rows = data?.items ?? [];

  const cols: Col<OrderRow>[] = [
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
    { id: 'customer', header: m().customer, cell: (r) => name(r.customer) },
    {
      id: 'st',
      header: S.ds.cols.status,
      cell: (r) => <StatusChip tone={ORDER_TONE[r.status]} label={m().orderStatus[r.status]} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={S.fin.pages.orders[0]}
        subtitle={S.fin.pages.orders[1]}
        actions={
          <Can perm="orders.create">
            <button type="button" className="ds-btn primary" onClick={() => setOpen('new')}>
              {m().newOrder}
            </button>
          </Can>
        }
      />
      <FilterToolbar
        searchKey={null}
        filters={[
          {
            key: 'customerId',
            label: m().customer,
            allLabel: S.ds.all,
            options: (customers?.items ?? []).map((c) => ({ value: c.id, label: name(c) })),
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
      {open === 'new' && (
        <NewOrder
          onClose={() => {
            setOpen(null);
            if (f.get('new')) navigate('/orders', { replace: true });
          }}
        />
      )}
      {open && open !== 'new' && (
        <OrderDrawer
          id={open}
          onClose={() => setOpen(null)}
          onIssue={(id) => navigate(`/orders/${id}/issue`)}
        />
      )}
    </>
  );
}

function OrderDrawer({
  id,
  onClose,
  onIssue,
}: {
  id: string;
  onClose: () => void;
  onIssue: (id: string) => void;
}) {
  const qc = useQueryClient();
  const name = useName();
  const itemName = useItemName();
  const { data: o, error } = useOrder(id);
  const [cancelling, setCancelling] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');
  const canClose = usePermission('orders.close');
  const canIssue = usePermission('finished.issue');
  const canReverse = usePermission('finished.reverse');
  const [reversing, setReversing] = useState<string | null>(null);

  if (!o) return <DrawerPending onClose={onClose} error={error} />;

  const refresh = () => qc.invalidateQueries({ queryKey: ['orders'] });
  const canAct = ['OPEN', 'PARTIAL'].includes(o.status);

  return (
    <>
      <SideDrawer
        wide
        open
        onClose={onClose}
        title={o.docNo}
        chip={<StatusChip tone={ORDER_TONE[o.status]} label={m().orderStatus[o.status]} />}
        footer={
          <>
            {canIssue && canAct && (
              <button type="button" className="ds-btn primary" onClick={() => onIssue(o.id)}>
                {m().newIssue}
              </button>
            )}
            {canClose && canAct && (
              <button type="button" className="ds-btn ghost" onClick={() => setClosing(true)}>
                {m().closeOrder}
              </button>
            )}
            {canClose && o.status === 'OPEN' && (
              <button type="button" className="ds-btn danger" onClick={() => setCancelling(true)}>
                {m().cancelOrder}
              </button>
            )}
          </>
        }
      >
        <InfoGrid
          items={[
            { label: m().customer, value: name(o.customer) },
            { label: S.ds.cols.date, value: formatDateTime(o.createdAt) },
            ...(o.notes ? [{ label: S.fab.m.notes, value: o.notes }] : []),
          ]}
        />
        <div className="ds-tbl short" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>{S.ds.m.item}</th>
                <th>{m().unit}</th>
                <th className="num">{m().remaining}</th>
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l) => {
                const total =
                  l.unit === 'SETS'
                    ? (l.qtySets ?? 0)
                    : Object.values(l.qtyPiecesBySize ?? {}).reduce((s, n) => s + n, 0);
                const issued = l.unit === 'SETS' ? l.setsIssued : l.piecesIssued;
                return (
                  <tr key={l.id}>
                    <td>
                      <ItemCell
                        name={itemName(l.item)}
                        code={l.item.code}
                        hex={l.item.colorHex ?? '#8a93a3'}
                      />
                    </td>
                    <td>{l.unit === 'SETS' ? m().sets : m().pieces}</td>
                    <td className="num">
                      {total - issued} / {total}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {o.issues.length > 0 && (
          <div className="ds-tbl short" style={{ marginTop: 10 }}>
            <table>
              <thead>
                <tr>
                  <th>{S.ds.cols.doc}</th>
                  <th>{S.ds.cols.date}</th>
                  <th>{S.ds.cols.status}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {o.issues.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <b>
                        <Ltr>{d.docNo}</Ltr>
                      </b>
                    </td>
                    <td>{formatDateTime(d.createdAt)}</td>
                    <td>
                      <StatusChip type="FINISHED_ISSUE" status={d.status} />
                    </td>
                    <td>
                      <PrintButton
                        small
                        path={`/finished/issues/${d.id}/pdf`}
                        fileName={d.docNo ?? d.id}
                        perms={['finished.issue', 'finished.view']}
                      />{' '}
                      {canReverse && d.status === 'POSTED' && (
                        <button
                          type="button"
                          className="ds-btn sm danger"
                          onClick={() => setReversing(d.id)}
                        >
                          {S.ds.rc.reverse}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SideDrawer>
      <ConfirmDialog
        open={!!reversing}
        onClose={() => setReversing(null)}
        title={S.ds.rc.reverse}
        message={
          <textarea
            className="ds-input"
            rows={3}
            value={reason}
            placeholder={m().reason}
            onChange={(e) => setReason(e.target.value)}
          />
        }
        confirmLabel={S.ds.rc.reverse}
        ready={!!reason.trim()}
        onConfirm={async () => {
          try {
            await reverseFinishedIssue(reversing!, reason);
            notifyOk(S.ds.rc.reverse);
            setReason('');
            setReversing(null);
            await Promise.all(
              ['orders', 'finished-issues', 'stock', 'me'].map((k) =>
                qc.invalidateQueries({ queryKey: [k] }),
              ),
            );
          } catch (e) {
            notifyError(e);
          }
        }}
      />
      <ConfirmDialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title={m().cancelOrder}
        message={m().cancelOrderWhy}
        confirmLabel={m().cancelOrder}
        onConfirm={async () => {
          try {
            await cancelOrder(o.id);
            notifyOk(m().cancelOrder);
            await refresh();
            onClose();
          } catch (e) {
            notifyError(e);
          }
        }}
      />
      <ConfirmDialog
        open={closing}
        onClose={() => setClosing(false)}
        title={m().closeOrder}
        message={
          <textarea
            className="ds-input"
            rows={3}
            value={reason}
            placeholder={m().reason}
            onChange={(e) => setReason(e.target.value)}
          />
        }
        confirmLabel={m().closeOrder}
        onConfirm={async () => {
          try {
            await closeOrder(o.id, reason);
            notifyOk(m().closeOrder);
            setReason('');
            await refresh();
            onClose();
          } catch (e) {
            notifyError(e);
          }
        }}
      />
    </>
  );
}

function NewOrder({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const name = useName();
  const itemName = useItemName();
  const { data: customers } = useCustomers();
  const { data: items } = useFinishedItems();
  const [customerId, setCustomerId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<OrderLineInput[]>([]);
  const [saving, setSaving] = useState(false);
  const styleColors = useMemo(() => (items?.items ?? []).filter((i) => !i.parentItemId), [items]);

  const addLine = () =>
    setLines((ls) => [...ls, { itemId: '', unit: 'SETS' as OrderUnit, qtySets: 1 }]);
  const updateLine = (i: number, patch: Partial<OrderLineInput>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLine = (i: number) => setLines((ls) => ls.filter((_, j) => j !== i));

  const save = async () => {
    if (!customerId || lines.length === 0) return;
    setSaving(true);
    try {
      await createOrder({ customerId, notes: notes.trim() || undefined, lines });
      notifyOk(m().newOrder);
      await qc.invalidateQueries({ queryKey: ['orders'] });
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
      title={S.fin.pages.orderNew[0]}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={saving || !customerId || lines.length === 0}
          onClick={() => void save()}
        >
          {S.common.save}
        </button>
      }
    >
      <label className="ds-fsel">
        <span>{m().customer}</span>
        <select
          className="ds-input"
          value={customerId}
          onChange={(e) => setCustomerId(e.target.value)}
        >
          <option value="">—</option>
          {(customers?.items ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {name(c)}
            </option>
          ))}
        </select>
      </label>
      <label className="ds-fsel">
        <span>
          {S.fab.m.notes} ({S.ds.m.optional})
        </span>
        <textarea
          className="ds-input"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <div style={{ marginTop: 10 }}>
        {lines.map((l, i) => (
          <div key={i} className="ds-row" style={{ marginBottom: 8, alignItems: 'flex-end' }}>
            <label className="ds-fsel">
              <span>{m().styleColor}</span>
              <select
                className="ds-input"
                value={l.itemId}
                onChange={(e) => updateLine(i, { itemId: e.target.value })}
              >
                <option value="">—</option>
                {styleColors.map((it) => (
                  <option key={it.id} value={it.id}>
                    {itemName(it)}
                  </option>
                ))}
              </select>
            </label>
            <label className="ds-fsel">
              <span>{m().unit}</span>
              <select
                className="ds-input"
                value={l.unit}
                onChange={(e) => updateLine(i, { unit: e.target.value as OrderUnit })}
              >
                <option value="SETS">{m().sets}</option>
                <option value="PIECES">{m().pieces}</option>
              </select>
            </label>
            {l.unit === 'SETS' ? (
              <label className="ds-fsel">
                <span>{m().sets}</span>
                <input
                  className="ds-input"
                  style={{ width: 80 }}
                  value={l.qtySets ?? ''}
                  onChange={(e) => updateLine(i, { qtySets: Number(e.target.value) })}
                />
              </label>
            ) : (
              <label className="ds-fsel">
                <span>{m().pieces}</span>
                <input
                  className="ds-input"
                  placeholder="48:4,50:6"
                  onChange={(e) => {
                    const map: Record<string, number> = {};
                    for (const part of e.target.value.split(',')) {
                      const [sz, q] = part.split(':');
                      if (sz && q) map[sz.trim()] = Number(q);
                    }
                    updateLine(i, { qtyPiecesBySize: map });
                  }}
                />
              </label>
            )}
            <button type="button" className="ds-btn ghost sm" onClick={() => removeLine(i)}>
              {S.common.remove}
            </button>
          </div>
        ))}
        <button type="button" className="ds-btn ghost" onClick={addLine}>
          {S.common.add}
        </button>
      </div>
    </SideDrawer>
  );
}
