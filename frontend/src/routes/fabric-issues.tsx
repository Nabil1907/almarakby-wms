import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Can } from '../components/can';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { PaperDrawer, seriesNo, useFabricRefresh, usePaperCols } from '../components/fabric-paper';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { Field, FormPage } from '../components/form-page';
import { PageHeader } from '../components/page-header';
import { PartyPicker, WarehousePicker } from '../components/pickers';
import { StockLines, linesReady, linesToDto, type StockLine } from '../components/stock-lines';
import { S } from '../i18n';
import {
  ISSUE_KINDS,
  createPaper,
  useFabricOrders,
  useMakers,
  usePapers,
  type FabricIssue,
  type FabricIssueKind,
} from '../lib/fabric';
import { useSeriesList } from '../lib/finished';
import { formatNumber } from '../lib/format';
import { useCustomers, useTree } from '../lib/master-data';
import { useName, type Named } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { useAnyPermission } from '../lib/permissions';
import { useStatusMap } from '../lib/statuses';
import { MATERIAL_KINDS, useWarehouse } from '../lib/warehouses';

const t = S.fab;
const m = S.fab.m;

/** Where the fabric of an issue goes: a series, a customer or an outside maker. */
function Target({ doc, name }: { doc: FabricIssue; name: (n: Named | null) => string }) {
  if (doc.series)
    return (
      <>
        {m.series} <Ltr>{seriesNo(doc.series)}</Ltr>
      </>
    );
  return <>{name(doc.workshop ?? doc.customer) || '—'}</>;
}

/** صرف القماش: every fabric issue, of the four kinds, with approval, printing and reversal. */
export function FabricIssuesRoute() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const name = useName();
  const { data: tree } = useTree('true');
  const status = useStatusMap();
  const [open, setOpen] = useState<string | null>(null);
  // The invoicing role sees sold fabric only: the other kinds are not offered.
  const all = useAnyPermission(['fabric.issue']);
  const { data, isLoading, error } = usePapers<FabricIssue>('fabric-issues', {
    kind: f.get('kind'),
    status: f.get('status'),
    factoryId: f.get('factoryId'),
  });
  const cols: Col<FabricIssue>[] = usePaperCols<FabricIssue>('FABRIC_ISSUE', [
    { id: 'kind', header: m.kind, cell: (r) => t.kind[r.fabricIssueKind] },
    { id: 'to', header: m.to, cell: (r) => <Target doc={r} name={name} /> },
  ]);
  return (
    <>
      <PageHeader
        title={t.pages.issues[0]}
        subtitle={t.pages.issues[1]}
        actions={
          <Can perm="fabric.issue">
            <button
              type="button"
              className="ds-btn primary"
              onClick={() => navigate('/fabric/issues/new')}
            >
              {m.newIssue}
            </button>
          </Can>
        }
      />
      <FilterToolbar
        searchKey={null}
        filters={[
          ...(all
            ? [
                {
                  key: 'kind',
                  label: m.kind,
                  options: ISSUE_KINDS.map((k) => ({ value: k, label: t.kind[k] })),
                },
              ]
            : []),
          {
            key: 'status',
            label: S.ds.cols.status,
            options: ['PENDING_APPROVAL', 'POSTED', 'REJECTED', 'REVERSED'].map((s) => ({
              value: s,
              label: status('FABRIC_ISSUE', s).label,
            })),
          },
          {
            key: 'factoryId',
            label: m.factory,
            options: (tree?.factories ?? []).map((x) => ({ value: x.id, label: name(x) })),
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
      {open && <IssueDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export function IssueDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const name = useName();
  return (
    <PaperDrawer<FabricIssue>
      path="fabric-issues"
      type="FABRIC_ISSUE"
      id={id}
      onClose={onClose}
      approveKey="fabric.issue.approve"
      reverseKey="fabric.issue"
      pdfKey="fabric.issue"
      facts={(d) => [
        { label: m.kind, value: t.kind[d.fabricIssueKind] },
        { label: m.to, value: <Target doc={d} name={name} /> },
        ...(d.paperSerialNo ? [{ label: m.paperNo, value: <Ltr>{d.paperSerialNo}</Ltr> }] : []),
        ...(d.recipientDocNo
          ? [{ label: m.recipientNo, value: <Ltr>{d.recipientDocNo}</Ltr> }]
          : []),
      ]}
    />
  );
}

/** A new issue. `?kind=&seriesId=&customerId=&orderId=&workshopId=` fills it from another screen. */
export function FabricIssueNewRoute() {
  const [from] = useSearchParams();
  const navigate = useNavigate();
  const name = useName();
  const refresh = useFabricRefresh();
  const given = (k: string) => from.get(k) ?? '';
  const [kind, setKind] = useState<FabricIssueKind>(
    ISSUE_KINDS.find((k) => k === given('kind')) ?? 'TO_CUTTING',
  );
  const [warehouseId, setWarehouseId] = useState('');
  const [seriesId, setSeriesId] = useState(given('seriesId'));
  const [customerId, setCustomerId] = useState(given('customerId'));
  const [workshopId, setWorkshopId] = useState(given('workshopId'));
  const [orderId, setOrderId] = useState(given('orderId'));
  const [paperNo, setPaperNo] = useState('');
  const [recipientNo, setRecipientNo] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<StockLine[]>([]);

  const warehouse = useWarehouse(warehouseId);
  const { data: openSeriesRows } = useSeriesList({ status: 'open' });
  const series = (openSeriesRows ?? []).filter(
    (s) => !warehouse || s.factoryId === warehouse.factoryId,
  );
  const picked = series.find((s) => s.id === seriesId);
  const { data: makers } = useMakers(kind === 'OUTSIDE_MAKER');
  const { data: customers } = useCustomers();
  const toCutting = kind === 'TO_CUTTING';
  const forCustomer = kind === 'SOLD' || kind === 'BACK_TO_CUSTOMER';
  // A customer's fabric may go to a maker too: then say whose it is.
  const makerOfCustomer = kind === 'OUTSIDE_MAKER' && warehouse?.kind === 'CUSTOMER_MATERIAL';
  const asksCustomer = forCustomer || makerOfCustomer;
  const seesOrders = useAnyPermission(['fabric_orders.manage']);
  const { data: orders } = useFabricOrders(
    { customerId, factoryId: warehouse?.factoryId, status: 'OPEN' },
    seesOrders && asksCustomer && !!customerId,
  );

  const owner = toCutting ? (picked?.customerId ?? '') : asksCustomer ? customerId : '';
  const owners = [...(kind === 'BACK_TO_CUSTOMER' ? [] : ['none']), ...(owner ? [owner] : [])];
  // Rolls were picked for one store and one owner: a change starts the picking again.
  const dropRolls = () => setLines((ls) => ls.map((l) => ({ ...l, rolls: [] })));
  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      dropRolls();
    };

  const ready =
    !!warehouse &&
    linesReady(lines) &&
    (toCutting ? !!picked : forCustomer ? !!customerId : !!workshopId);
  const save = useMutation({
    mutationFn: () =>
      createPaper<FabricIssue>('fabric-issues', {
        factoryId: warehouse!.factoryId,
        warehouseId,
        kind,
        ...(toCutting ? { seriesId } : {}),
        ...(asksCustomer && customerId ? { customerId } : {}),
        ...(kind === 'OUTSIDE_MAKER' ? { workshopId } : {}),
        ...(asksCustomer && orders?.items.some((o) => o.id === orderId)
          ? { customerFabricOrderId: orderId }
          : {}),
        paperSerialNo: paperNo,
        recipientDocNo: recipientNo,
        notes,
        lines: linesToDto(lines),
      }),
    onSuccess: async (doc) => {
      notifyOk(`${doc.docNo}: ${doc.status === 'PENDING_APPROVAL' ? m.sentForApproval : m.saved}`);
      await refresh();
      navigate('/fabric/issues');
    },
  });

  return (
    <>
      <PageHeader title={t.pages.issueNew[0]} subtitle={t.pages.issueNew[1]} />
      <FormPage
        header={
          <>
            <div className="ds-tabs" role="tablist" aria-label={m.kind}>
              {ISSUE_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={kind === k}
                  className={kind === k ? 'on' : ''}
                  onClick={() => {
                    change(setKind)(k);
                    // Only customers' fabric goes back to a customer, and it has a store of its own.
                    if (k === 'BACK_TO_CUSTOMER' && warehouse?.kind !== 'CUSTOMER_MATERIAL')
                      setWarehouseId('');
                  }}
                >
                  {t.kind[k]}
                </button>
              ))}
            </div>
            <div className="ds-two">
              <WarehousePicker
                label={m.warehouse}
                kind={kind === 'BACK_TO_CUSTOMER' ? 'CUSTOMER_MATERIAL' : MATERIAL_KINDS}
                value={warehouseId}
                onChange={change(setWarehouseId)}
              />
              {toCutting && (
                <Field label={m.series}>
                  <select
                    className="ds-input"
                    value={picked ? seriesId : ''}
                    onChange={(e) => change(setSeriesId)(e.target.value)}
                  >
                    <option value="" />
                    {series.map((s) => (
                      <option key={s.id} value={s.id}>
                        {[s.displayNo, name(s.customer)].filter(Boolean).join(' · ')}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {kind === 'OUTSIDE_MAKER' && (
                <Field label={m.maker}>
                  <select
                    className="ds-input"
                    value={workshopId}
                    onChange={(e) => setWorkshopId(e.target.value)}
                  >
                    <option value="" />
                    {(makers?.items ?? []).map((w) => (
                      <option key={w.id} value={w.id}>
                        {name(w)}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {forCustomer && !given('customerId') && (
                <PartyPicker
                  type="customer"
                  label={m.customer}
                  value={customerId}
                  onChange={change(setCustomerId)}
                />
              )}
              {forCustomer && given('customerId') && (
                <Field label={m.customer}>
                  <input
                    className="ds-input"
                    readOnly
                    value={name(customers?.items.find((c) => c.id === customerId))}
                  />
                </Field>
              )}
            </div>
            {(makerOfCustomer || (orders?.items.length ?? 0) > 0) && (
              <div className="ds-two">
                {makerOfCustomer && (
                  <PartyPicker
                    type="customer"
                    label={m.customer}
                    value={customerId}
                    onChange={change(setCustomerId)}
                  />
                )}
                {(orders?.items.length ?? 0) > 0 && (
                  <Field label={`${m.order} (${m.optional})`}>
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
              </div>
            )}
            <div className="ds-three">
              <Field label={`${m.paperNo} (${m.optional})`}>
                <input
                  className="ds-input"
                  dir="ltr"
                  value={paperNo}
                  onChange={(e) => setPaperNo(e.target.value)}
                />
              </Field>
              <Field label={`${m.recipientNo} (${m.optional})`}>
                <input
                  className="ds-input"
                  dir="ltr"
                  value={recipientNo}
                  onChange={(e) => setRecipientNo(e.target.value)}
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
          <StockLines
            lines={lines}
            onChange={setLines}
            warehouseId={warehouseId}
            warehouseKind={warehouse?.kind}
            owners={owners}
          />
        }
        summary={
          <span>
            {m.rolls}: {formatNumber(lines.reduce((n, l) => n + l.rolls.length, 0))}
          </span>
        }
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !ready}
              onClick={() => save.mutate()}
            >
              {m.save}
            </button>
            <button type="button" className="ds-btn" onClick={() => navigate('/fabric/issues')}>
              {S.ds.cancel}
            </button>
          </>
        }
      />
    </>
  );
}
