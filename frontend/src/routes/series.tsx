import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Ltr } from '../components/doc-no';
import { Can } from '../components/can';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { PrintButton } from '../components/print-button';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { QtyInput } from '../components/qty-input';
import { useFabricOrders } from '../lib/fabric';
import { S } from '../i18n';
import {
  closeSeries,
  openSeries,
  recordSeriesVariance,
  setSeriesPlan,
  useFinishedItems,
  useSeries,
  useSeriesList,
  type SeriesDetail,
  type SeriesRow,
  type VarianceReason,
} from '../lib/finished';
import { cardLink } from '../lib/production-board';
import { formatDateTime, formatQty } from '../lib/format';
import { useCustomers, useTree } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { useAnyPermission, usePermission } from '../lib/permissions';

const m = () => S.fin.m;
const REASONS: VarianceReason[] = [
  'STILL_IN_PRODUCTION',
  'CUTTING_WASTE',
  'PRODUCTION_WASTE',
  'OTHER',
];

export function SeriesRoute() {
  const f = useUrlFilters();
  const name = useName();
  const { data: tree } = useTree('true');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const {
    data: rows,
    isLoading,
    error,
  } = useSeriesList({ factoryId: f.get('factoryId'), status: f.get('status') });
  const factories = tree?.factories ?? [];

  const cols: Col<SeriesRow>[] = [
    { id: 'no', header: m().series, cell: (r) => <b>{r.displayNo}</b> },
    { id: 'factory', header: m().factory, cell: (r) => name(r.factory) },
    { id: 'customer', header: m().customer, cell: (r) => (r.customer ? name(r.customer) : '—') },
    {
      id: 'at',
      header: S.ds.cols.date,
      sortValue: (r) => r.createdAt,
      cell: (r) => formatDateTime(r.createdAt),
    },
    {
      id: 'st',
      header: S.ds.cols.status,
      cell: (r) => (
        <StatusChip
          tone={r.isClosed ? 'muted' : 'ok'}
          label={r.isClosed ? m().seriesClosed : m().seriesOpen}
        />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={S.fin.pages.series[0]}
        subtitle={S.fin.pages.series[1]}
        actions={
          <Can perm="series.manage">
            <button type="button" className="ds-btn primary" onClick={() => setCreating(true)}>
              {m().openSeries}
            </button>
          </Can>
        }
      />
      <FilterToolbar
        searchKey={null}
        filters={[
          {
            key: 'factoryId',
            label: m().factory,
            allLabel: S.ds.all,
            options: factories.map((f2) => ({ value: f2.id, label: name(f2) })),
          },
          {
            key: 'status',
            label: S.ds.cols.status,
            allLabel: S.ds.all,
            options: [
              { value: 'open', label: m().seriesOpen },
              { value: 'closed', label: m().seriesClosed },
            ],
          },
        ]}
      />
      <DataTable
        columns={cols}
        rows={rows ?? []}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onOpen={(r) => setOpen(r.id)}
      />
      {open && <SeriesDrawer id={open} onClose={() => setOpen(null)} />}
      {creating && (
        <NewSeries
          onClose={(openedId) => {
            setCreating(false);
            // The next thing a new series needs is its plan.
            if (openedId) setOpen(openedId);
          }}
        />
      )}
    </>
  );
}

function SeriesDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const name = useName();
  const itemName = useItemName();
  const { data: s, error } = useSeries(id);
  const canReconcile = usePermission(
    'series.reconcile',
    s ? { factoryId: s.factoryId } : undefined,
  );
  const canPlan = usePermission('series.manage', s ? { factoryId: s.factoryId } : undefined);
  const seesProduction = usePermission(
    'production.view',
    s ? { factoryId: s.factoryId } : undefined,
  );
  const navigate = useNavigate();
  const [planning, setPlanning] = useState(false);
  const [recording, setRecording] = useState<string | null>(null);
  const [reason, setReason] = useState<VarianceReason>('OTHER');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  // More pieces than planned are not waste or still in production: only "other" explains them.
  const surplus = !!s?.reconciliation.some((r) => r.itemId === recording && r.unexplained < 0);

  if (!s) return <DrawerPending onClose={onClose} error={error} />;

  /** One of the sizes of each model of the series. */
  const models = [
    ...new Map(
      s.reconciliation.flatMap((r) =>
        r.item?.parentItemId ? [[r.item.parentItemId, r.item] as const] : [],
      ),
    ).values(),
  ];
  const refresh = () => qc.invalidateQueries({ queryKey: ['series'] });

  return (
    <SideDrawer
      wide
      open
      onClose={onClose}
      title={s.displayNo}
      chip={
        <StatusChip
          tone={s.isClosed ? 'muted' : 'ok'}
          label={s.isClosed ? m().seriesClosed : m().seriesOpen}
        />
      }
      footer={
        <>
          <PrintButton
            path={`/series/${s.id}/pdf`}
            fileName={s.displayNo}
            perms={['series.reconcile', 'series.manage', 'series.view']}
          />
          {!s.isClosed && (
            <PrintButton
              label={S.prod.scan.print}
              path={`/production/tags/${s.id}/pdf`}
              fileName={`scan-cards-${s.displayNo}`}
              perms={['production.view']}
            />
          )}
          {canReconcile && !s.isClosed && (
            <button
              type="button"
              className="ds-btn ok"
              onClick={async () => {
                try {
                  await closeSeries(s.id);
                  notifyOk(m().closeSeries);
                  await refresh();
                  onClose();
                } catch (e) {
                  notifyError(e);
                }
              }}
            >
              {m().closeSeries}
            </button>
          )}
        </>
      }
    >
      <InfoGrid
        items={[
          { label: m().factory, value: name(s.factory) },
          ...(s.customer ? [{ label: m().customer, value: name(s.customer) }] : []),
        ]}
      />
      {canPlan && !s.isClosed && !planning && (
        <button
          type="button"
          className="ds-btn sm"
          style={{ marginTop: 10 }}
          onClick={() => setPlanning(true)}
        >
          {m().planSet}
        </button>
      )}
      {seesProduction && models.length > 0 && (
        <div className="ds-row" style={{ marginTop: 10 }}>
          {models.map((i) => (
            <button
              key={i.parentItemId}
              type="button"
              className="ds-btn sm"
              onClick={() => navigate(cardLink(s.id, i.parentItemId!))}
            >
              {S.prod.card.title}
              {models.length > 1 && ` · ${itemName(i)}`}
            </button>
          ))}
        </div>
      )}
      {planning && (
        <PlanEditor
          series={s}
          onClose={() => setPlanning(false)}
          onSaved={async () => {
            await refresh();
            setPlanning(false);
          }}
        />
      )}
      {s.reconciliation.length > 0 && (
        <div className="ds-tbl short fit" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>{S.ds.m.item}</th>
                <th className="num">{m().planned}</th>
                <th className="num">{m().received}</th>
                <th className="num">{m().unexplained}</th>
                {canReconcile && !s.isClosed && <th />}
              </tr>
            </thead>
            <tbody>
              {s.reconciliation.map((r) => (
                <tr key={r.itemId}>
                  <td>
                    {r.item
                      ? `${itemName(r.item)}${r.item.size ? ` · ${m().size} ${r.item.size}` : ''}`
                      : '—'}
                  </td>
                  <td className="num">{r.planned}</td>
                  <td className="num">{r.received}</td>
                  <td className={`num${r.unexplained !== 0 ? ' ds-neg' : ''}`}>
                    <Ltr>{r.unexplained}</Ltr>
                  </td>
                  {canReconcile && !s.isClosed && (
                    <td>
                      <div className="ds-actions">
                        {r.suggestedWaste > 0 && (
                          <button
                            type="button"
                            className="ds-btn sm"
                            onClick={() => {
                              setRecording(r.itemId);
                              setReason('PRODUCTION_WASTE');
                              setQty(String(r.suggestedWaste));
                            }}
                          >
                            {S.prod.waste.suggest(r.suggestedWaste)}
                          </button>
                        )}
                        {r.unexplained !== 0 && (
                          <button
                            type="button"
                            className="ds-btn ghost sm"
                            onClick={() => {
                              setRecording(r.itemId);
                              setReason('OTHER');
                            }}
                          >
                            {m().recordVariance}
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <FabricAtCutting series={s} canWriteOff={canReconcile} onSaved={refresh} />
      {recording && (
        <div className="ds-form" style={{ marginTop: 12 }}>
          <label className="ds-fsel">
            <span>{m().reason}</span>
            <select
              className="ds-input"
              value={reason}
              onChange={(e) => setReason(e.target.value as VarianceReason)}
            >
              {(surplus ? (['OTHER'] as const) : REASONS).map((r) => (
                <option key={r} value={r}>
                  {m()[r]}
                </option>
              ))}
            </select>
          </label>
          <label className="ds-fsel">
            <span>{m().qty}</span>
            <input className="ds-input" value={qty} onChange={(e) => setQty(e.target.value)} />
          </label>
          <label className="ds-fsel">
            <span>{m().note}</span>
            <input className="ds-input" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button
            type="button"
            className="ds-btn primary"
            onClick={async () => {
              try {
                await recordSeriesVariance(s.id, {
                  itemId: recording,
                  reason,
                  qty: Number(qty),
                  note: note || undefined,
                });
                notifyOk(m().recordVariance);
                setRecording(null);
                setQty('');
                setNote('');
                await refresh();
              } catch (e) {
                notifyError(e);
              }
            }}
          >
            {S.common.save}
          </button>
        </div>
      )}
    </SideDrawer>
  );
}

/** What is wanted of each size, one style at a time. Saving sends the whole plan, so other styles stay as they were. */
function PlanEditor({
  series: s,
  onClose,
  onSaved,
}: {
  series: SeriesDetail;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const itemName = useItemName();
  const { data: items } = useFinishedItems();
  const all = useMemo(() => items?.items ?? [], [items]);
  const [plan, setPlan] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      s.reconciliation.filter((r) => r.planned > 0).map((r) => [r.itemId, String(r.planned)]),
    ),
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Opens on the style the series already has.
  const known = all.find((i) => i.parentItemId && s.reconciliation.some((r) => r.itemId === i.id));
  const styleId = picked ?? known?.parentItemId ?? '';
  const sizes = all.filter((i) => i.parentItemId === styleId);
  const valid = Object.values(plan).every((q) => q === '' || /^\d{1,6}$/.test(q));
  const total = Object.values(plan).reduce((sum, q) => sum + (Number(q) || 0), 0);

  const save = async () => {
    setSaving(true);
    try {
      await setSeriesPlan(
        s.id,
        Object.entries(plan)
          .filter(([, q]) => Number(q) > 0)
          .map(([itemId, q]) => ({ itemId, plannedQty: Number(q) })),
      );
      notifyOk(m().savePlan);
      await onSaved();
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ds-form" style={{ marginTop: 12 }} aria-label={m().planTitle}>
      <b>{m().planTitle}</b>
      <p className="ds-muted ds-small">{m().planHint}</p>
      <label className="ds-fsel">
        <span>{m().styleColor}</span>
        <select className="ds-input" value={styleId} onChange={(e) => setPicked(e.target.value)}>
          <option value="">—</option>
          {all
            .filter((i) => !i.parentItemId)
            .map((i) => (
              <option key={i.id} value={i.id}>
                {itemName(i)} ({i.code})
              </option>
            ))}
        </select>
      </label>
      {styleId && sizes.length === 0 && <p className="ds-muted ds-small">{m().noSizes}</p>}
      {sizes.length > 0 && (
        <div className="ds-tbl short fit" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>{m().size}</th>
                <th className="num">{m().planned}</th>
                <th className="num">{m().received}</th>
              </tr>
            </thead>
            <tbody>
              {sizes.map((i) => (
                <tr key={i.id}>
                  <td>{i.size}</td>
                  <td className="num">
                    <input
                      className="ds-input"
                      style={{ width: 90 }}
                      inputMode="numeric"
                      aria-label={`${m().planned} ${i.size}`}
                      value={plan[i.id] ?? ''}
                      onChange={(e) => setPlan((p) => ({ ...p, [i.id]: e.target.value.trim() }))}
                    />
                  </td>
                  <td className="num">
                    {s.reconciliation.find((r) => r.itemId === i.id)?.received ?? 0}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="ds-row" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="ds-btn primary"
          disabled={saving || !valid}
          onClick={() => void save()}
        >
          {m().savePlan} ({total})
        </button>
        <button type="button" className="ds-btn ghost" onClick={onClose}>
          {S.common.cancel}
        </button>
      </div>
    </section>
  );
}

/** Fabric cut for the series: what is still at cutting comes back or is written off before it closes. */
function FabricAtCutting({
  series: s,
  canWriteOff,
  onSaved,
}: {
  series: SeriesDetail;
  canWriteOff: boolean;
  onSaved: () => Promise<unknown>;
}) {
  const navigate = useNavigate();
  const name = useName();
  const itemName = useItemName();
  const mayIssue = useAnyPermission(['fabric.issue']);
  const mayReturn = useAnyPermission(['fabric.return_from_cutting']);
  const [row, setRow] = useState<SeriesDetail['fabric'][number] | null>(null);
  const [qty, setQty] = useState('');
  const t = S.fab.m;
  const left = Number(row?.outstanding ?? 0);
  const waiting = s.fabric.some((f) => Number(f.outstanding) > 0);
  const writeOff = async () => {
    try {
      await recordSeriesVariance(s.id, {
        itemId: row!.itemId,
        reason: 'FABRIC_CONSUMED',
        qty: Number(qty),
      });
      notifyOk(t.writeOff);
      await onSaved();
    } catch (e) {
      notifyError(e);
    }
  };
  return (
    <section style={{ marginTop: 18 }}>
      <div className="ds-row" style={{ justifyContent: 'space-between' }}>
        <b>{t.floorTitle}</b>
        {!s.isClosed && (
          <span className="ds-row">
            {mayIssue && (
              <button
                type="button"
                className="ds-btn sm"
                onClick={() => navigate(`/fabric/issues/new?kind=TO_CUTTING&seriesId=${s.id}`)}
              >
                {t.issueToCutting}
              </button>
            )}
            {mayReturn && waiting && (
              <button
                type="button"
                className="ds-btn sm"
                onClick={() => navigate(`/fabric/cutting-returns/new?seriesId=${s.id}`)}
              >
                {t.newCuttingReturn}
              </button>
            )}
          </span>
        )}
      </div>
      {s.fabric.length === 0 ? (
        <p className="ds-muted ds-small">{t.floorEmpty}</p>
      ) : (
        <div className="ds-tbl short fit" style={{ marginTop: 8 }}>
          <table>
            <thead>
              <tr>
                <th>{t.item}</th>
                <th className="num">{t.issued}</th>
                <th className="num">{t.backFromCutting}</th>
                <th className="num">{t.consumed}</th>
                <th className="num">{t.onFloor}</th>
                {canWriteOff && !s.isClosed && <th />}
              </tr>
            </thead>
            <tbody>
              {s.fabric.map((f) => (
                <tr key={f.itemId}>
                  <td>{f.item ? itemName(f.item) : '—'}</td>
                  <td className="num">{formatQty(f.issued)}</td>
                  <td className="num">{formatQty(f.returned)}</td>
                  <td className="num">{formatQty(f.consumed)}</td>
                  <td className={`num${Number(f.outstanding) !== 0 ? ' ds-neg' : ''}`}>
                    <b>{formatQty(f.outstanding)}</b>
                  </td>
                  {canWriteOff && !s.isClosed && (
                    <td>
                      {Number(f.outstanding) > 0 && (
                        <button
                          type="button"
                          className="ds-btn ghost sm"
                          onClick={() => {
                            setRow(f);
                            setQty(String(Number(f.outstanding)));
                          }}
                        >
                          {t.writeOff}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!s.isClosed && waiting && <p className="ds-muted ds-small">{t.floorNote}</p>}
      <ConfirmDialog
        open={!!row}
        onClose={() => setRow(null)}
        title={t.writeOff}
        message={
          <>
            {t.writeOffWhy(formatQty(left))}
            <QtyInput
              label={t.total}
              unit={name(row?.item?.base.stockUnit)}
              value={qty}
              onChange={setQty}
            />
          </>
        }
        confirmLabel={t.writeOff}
        ready={Number(qty) > 0 && Number(qty) <= left}
        onConfirm={writeOff}
      />
    </section>
  );
}

function NewSeries({ onClose }: { onClose: (openedId?: string) => void }) {
  const qc = useQueryClient();
  const name = useName();
  const { data: tree } = useTree('true');
  const { data: customers } = useCustomers();
  const [factoryId, setFactoryId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [orderId, setOrderId] = useState('');
  const seesOrders = useAnyPermission(['fabric_orders.manage']);
  const { data: orders } = useFabricOrders(
    { factoryId, status: 'OPEN' },
    seesOrders && !!factoryId,
  );
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!factoryId) return;
    setSaving(true);
    try {
      const opened = await openSeries({
        factoryId,
        customerId: customerId || null,
        customerFabricOrderId: orderId || null,
      });
      notifyOk(m().openSeries);
      await qc.invalidateQueries({ queryKey: ['series'] });
      onClose(opened.id);
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <SideDrawer
      open
      onClose={() => onClose()}
      title={m().openSeries}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={saving}
          onClick={() => void save()}
        >
          {S.common.save}
        </button>
      }
    >
      <label className="ds-fsel">
        <span>{m().factory}</span>
        <select
          className="ds-input"
          value={factoryId}
          onChange={(e) => {
            setFactoryId(e.target.value);
            setOrderId('');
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
      {(orders?.items.length ?? 0) > 0 && (
        <label className="ds-fsel">
          <span>
            {S.fab.m.fromOrder} ({S.ds.m.optional})
          </span>
          <select
            className="ds-input"
            value={orderId}
            onChange={(e) => {
              setOrderId(e.target.value);
              // The series takes the order's customer.
              const order = orders!.items.find((o) => o.id === e.target.value);
              if (order) setCustomerId(order.customerId);
            }}
          >
            <option value="">—</option>
            {orders!.items.map((o) => (
              <option key={o.id} value={o.id}>
                {[o.displayNo, name(o.customer), o.model].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="ds-fsel">
        <span>
          {m().customer} ({S.ds.m.optional})
        </span>
        <select
          className="ds-input"
          value={customerId}
          disabled={!!orderId}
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
    </SideDrawer>
  );
}
