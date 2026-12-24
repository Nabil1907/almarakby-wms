import { IconX } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Attachments } from '../components/attachments';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { useFabricRefresh } from '../components/fabric-paper';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { Field, FormPage } from '../components/form-page';
import { InfoGrid } from '../components/info-grid';
import { ItemCell } from '../components/item-cell';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { ItemPicker, PartyPicker } from '../components/pickers';
import { QtyInput } from '../components/qty-input';
import { PrintButton } from '../components/print-button';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import {
  closeFabricOrder,
  createFabricOrder,
  useFabricOrder,
  useFabricOrders,
  type FabricOrderRow,
} from '../lib/fabric';
import { openSeries, useSeriesList } from '../lib/finished';
import { formatDateTime, formatQty } from '../lib/format';
import { ownerLabel } from '../lib/item-owner';
import { useCustomers, useTree, type ItemRow } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { useAnyPermission, usePermission } from '../lib/permissions';
import { itemKind } from '../lib/stock';

const t = S.fab;
const m = S.fab.m;

const OrderChip = ({ status }: { status: 'OPEN' | 'CLOSED' }) => (
  <StatusChip
    tone={status === 'OPEN' ? 'ok' : 'muted'}
    label={status === 'OPEN' ? m.orderOpen : m.orderClosed}
  />
);

/** طلبيات قماش العملاء: what each customer's fabric order received, spent and has left. */
export function FabricOrdersRoute() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const name = useName();
  const { data: tree } = useTree('true');
  const { data: customers } = useCustomers();
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error } = useFabricOrders({
    factoryId: f.get('factoryId'),
    customerId: f.get('customerId'),
    status: f.get('status'),
  });
  const cols: Col<FabricOrderRow>[] = [
    {
      id: 'no',
      header: m.order,
      cell: (r) => (
        <b>
          <Ltr>{r.displayNo}</Ltr>
        </b>
      ),
    },
    {
      id: 'at',
      header: S.ds.cols.date,
      sortValue: (r) => r.createdAt,
      cell: (r) => formatDateTime(r.createdAt),
    },
    {
      id: 'customer',
      header: m.customer,
      sortValue: (r) => name(r.customer),
      cell: (r) => name(r.customer),
    },
    { id: 'model', header: m.model, cell: (r) => r.model ?? '—' },
    { id: 'items', header: m.items, num: true, cell: (r) => r.lines.length },
    { id: 'factory', header: m.factory, cell: (r) => name(r.factory) },
    { id: 'st', header: S.ds.cols.status, cell: (r) => <OrderChip status={r.status} /> },
  ];
  return (
    <>
      <PageHeader
        title={t.pages.orders[0]}
        subtitle={t.pages.orders[1]}
        actions={
          <button
            type="button"
            className="ds-btn primary"
            onClick={() => navigate('/fabric/orders/new')}
          >
            {m.newOrder}
          </button>
        }
      />
      <FilterToolbar
        searchKey={null}
        filters={[
          {
            key: 'factoryId',
            label: m.factory,
            options: (tree?.factories ?? []).map((x) => ({ value: x.id, label: name(x) })),
          },
          {
            key: 'customerId',
            label: m.customer,
            options: (customers?.items ?? []).map((c) => ({ value: c.id, label: name(c) })),
          },
          {
            key: 'status',
            label: S.ds.cols.status,
            options: [
              { value: 'OPEN', label: m.orderOpen },
              { value: 'CLOSED', label: m.orderClosed },
            ],
          },
        ]}
      />
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onOpen={(r) => setOpen(r.id)}
      />
      {open && <OrderDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function OrderDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const navigate = useNavigate();
  const name = useName();
  const itemName = useItemName();
  const refresh = useFabricRefresh();
  const { data: o, error } = useFabricOrder(id);
  const at = o && { factoryId: o.factoryId };
  const maySeries = usePermission('series.manage', at);
  const mayIssue = useAnyPermission(['fabric.issue']);
  const { data: allSeries } = useSeriesList({ factoryId: o?.factoryId });
  const [closing, setClosing] = useState(false);
  const close = useMutation({
    mutationFn: () => closeFabricOrder(id),
    onSuccess: async () => {
      notifyOk(m.orderClosed);
      await refresh();
    },
  });
  const cut = useMutation({
    mutationFn: () => openSeries({ factoryId: o!.factoryId, customerFabricOrderId: id }),
    onSuccess: async (s) => {
      notifyOk(`${m.series} ${s.displayNo}`);
      await refresh();
    },
  });
  if (!o) return <DrawerPending onClose={onClose} error={error} />;
  const series = (allSeries ?? []).filter((s) => s.customerFabricOrderId === id);
  const issue = (params: Record<string, string>) =>
    navigate(`/fabric/issues/new?${new URLSearchParams(params).toString()}`);
  return (
    <>
      <SideDrawer
        wide
        open
        onClose={onClose}
        title={o.displayNo}
        subtitle={name(o.customer)}
        chip={<OrderChip status={o.status} />}
        footer={
          <>
            <PrintButton
              path={`/customer-fabric-orders/${id}/pdf`}
              fileName={o.displayNo}
              perms={['fabric_orders.manage']}
            />
            {o.status === 'OPEN' && (
              <>
                {maySeries && (
                  <button
                    type="button"
                    className="ds-btn primary"
                    disabled={cut.isPending}
                    onClick={() => cut.mutate()}
                  >
                    {m.openSeries}
                  </button>
                )}
                {mayIssue && (
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() =>
                      issue({ kind: 'BACK_TO_CUSTOMER', customerId: o.customerId, orderId: id })
                    }
                  >
                    {m.giveBack}
                  </button>
                )}
                <button type="button" className="ds-btn ghost" onClick={() => setClosing(true)}>
                  {m.closeOrder}
                </button>
              </>
            )}
          </>
        }
      >
        <InfoGrid
          items={[
            { label: m.factory, value: name(o.factory) },
            { label: S.ds.cols.date, value: formatDateTime(o.createdAt) },
            ...(o.model ? [{ label: m.model, value: o.model }] : []),
            ...(o.notes ? [{ label: m.notes, value: o.notes }] : []),
          ]}
        />
        {series.length > 0 && (
          <div className="ds-row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
            {series.map((s) => (
              <span key={s.id} className="ds-row">
                {m.series}{' '}
                <b>
                  <Ltr>{s.displayNo}</Ltr>
                </b>
                {!s.isClosed && mayIssue && (
                  <button
                    type="button"
                    className="ds-btn sm"
                    onClick={() => issue({ kind: 'TO_CUTTING', seriesId: s.id })}
                  >
                    {m.issueToCutting}
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
        <div className="ds-tbl fit" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>{m.item}</th>
                <th className="num">{m.expected}</th>
                <th className="num">{m.received}</th>
                <th className="num">{m.toCutting}</th>
                <th className="num">{m.backFromCutting}</th>
                <th className="num">{m.otherwise}</th>
                <th className="num">{m.remaining}</th>
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l) => (
                <Fragment key={l.itemId}>
                  <tr>
                    <td>
                      <ItemCell
                        name={itemName(l.item)}
                        code={l.item.code}
                        hex={l.item.colorHex ?? '#8a93a3'}
                        kind={itemKind(l.item.base.category.code)}
                      />
                      {l.supplierColorNo && (
                        <small className="ds-muted">
                          {m.supplierColor}: <Ltr>{l.supplierColorNo}</Ltr>
                        </small>
                      )}
                    </td>
                    <td className="num">{l.expectedMeters ? formatQty(l.expectedMeters) : '—'}</td>
                    <td className="num">{formatQty(l.received)}</td>
                    <td className="num">{formatQty(l.issuedToCutting)}</td>
                    <td className="num">{formatQty(l.returnedFromCutting)}</td>
                    <td className="num">{formatQty(l.issuedOtherwise)}</td>
                    <td className="num">
                      <b>{formatQty(l.remaining)}</b>
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={7}>
                      <Attachments
                        owner="fabric-order-lines"
                        documentId={l.id}
                        title={m.samplePhoto}
                        addKeys={['fabric_orders.manage']}
                        scope={{ factoryId: o.factoryId }}
                      />
                      <div className="ds-small">
                        {l.remainingRolls.length > 0
                          ? `${m.remainingRolls}: `
                          : Number(l.received) > 0 && m.noRollsLeft}
                        {l.remainingRolls.map((r) => (
                          <span key={r.id} style={{ marginInlineEnd: 8 }}>
                            <Ltr>{r.code}</Ltr> ({formatQty(r.remainingLength)})
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </SideDrawer>
      <ConfirmDialog
        open={closing}
        onClose={() => setClosing(false)}
        title={m.closeOrder}
        message={m.closeOrderWhy}
        confirmLabel={m.closeOrder}
        onConfirm={() => close.mutate()}
      />
    </>
  );
}

interface NewLine {
  item: ItemRow;
  supplierColorNo: string;
  expectedMeters: string;
}

export function FabricOrderNewRoute() {
  const navigate = useNavigate();
  const name = useName();
  const itemName = useItemName();
  const refresh = useFabricRefresh();
  const { data: tree } = useTree('true');
  const factories = tree?.factories ?? [];
  const [chosenFactory, setFactoryId] = useState('');
  // Someone with a single factory has nothing to choose.
  const factoryId = chosenFactory || (tree?.factories.length === 1 ? tree.factories[0].id : '');
  const [customerId, setCustomerId] = useState('');
  const [model, setModel] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<NewLine[]>([]);
  const patch = (id: string, p: Partial<NewLine>) =>
    setLines(lines.map((l) => (l.item.id === id ? { ...l, ...p } : l)));
  const save = useMutation({
    mutationFn: () =>
      createFabricOrder({
        factoryId,
        customerId,
        model,
        notes,
        lines: lines.map((l) => ({
          itemId: l.item.id,
          supplierColorNo: l.supplierColorNo,
          expectedMeters: l.expectedMeters || undefined,
        })),
      }),
    onSuccess: async (o) => {
      notifyOk(`${m.order} ${o.displayNo}`);
      await refresh();
      navigate('/fabric/orders');
    },
  });
  return (
    <>
      <PageHeader title={t.pages.orderNew[0]} subtitle={t.pages.orderNew[1]} />
      <FormPage
        header={
          <>
            <div className="ds-two">
              <Field label={m.factory}>
                <select
                  className="ds-input"
                  value={factoryId}
                  onChange={(e) => setFactoryId(e.target.value)}
                >
                  <option value="" />
                  {factories.map((x) => (
                    <option key={x.id} value={x.id}>
                      {name(x)}
                    </option>
                  ))}
                </select>
              </Field>
              <PartyPicker
                type="customer"
                label={m.customer}
                value={customerId}
                onChange={setCustomerId}
              />
            </div>
            <div className="ds-two">
              <Field label={`${m.model} (${m.optional})`}>
                <input
                  className="ds-input"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
              </Field>
              <Field label={`${m.notes} (${m.optional})`}>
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
            <ItemPicker
              trackingMode="ROLL"
              placeholder={S.md.pickers.searchItem}
              onPick={(item) =>
                !lines.some((l) => l.item.id === item.id) &&
                setLines([...lines, { item, supplierColorNo: '', expectedMeters: '' }])
              }
            />
            {lines.map((l) => (
              <div className="ds-fline" key={l.item.id} style={{ marginTop: 10 }}>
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
                    onClick={() => setLines(lines.filter((x) => x !== l))}
                  >
                    <IconX size={16} />
                  </button>
                </div>
                <div className="ds-two">
                  <QtyInput
                    label={`${m.expected} (${m.optional})`}
                    unit={name(l.item.base.stockUnit)}
                    value={l.expectedMeters}
                    onChange={(expectedMeters) => patch(l.item.id, { expectedMeters })}
                  />
                  <Field label={`${m.supplierColor} (${m.optional})`}>
                    <input
                      className="ds-input"
                      dir="ltr"
                      value={l.supplierColorNo}
                      onChange={(e) => patch(l.item.id, { supplierColorNo: e.target.value })}
                    />
                  </Field>
                </div>
              </div>
            ))}
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !factoryId || !customerId || lines.length === 0}
              onClick={() => save.mutate()}
            >
              {m.save}
            </button>
            <button type="button" className="ds-btn" onClick={() => navigate('/fabric/orders')}>
              {S.ds.cancel}
            </button>
          </>
        }
      />
    </>
  );
}
