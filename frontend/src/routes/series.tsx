import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Can } from '../components/can';
import { DataTable, type Col } from '../components/data-table';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import {
  closeSeries,
  openSeries,
  recordSeriesVariance,
  useSeries,
  useSeriesList,
  type SeriesRow,
  type VarianceReason,
} from '../lib/finished';
import { formatDateTime } from '../lib/format';
import { useCustomers, useTree } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';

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
      {creating && <NewSeries onClose={() => setCreating(false)} />}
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
  const [recording, setRecording] = useState<string | null>(null);
  const [reason, setReason] = useState<VarianceReason>('OTHER');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');

  if (!s) return <DrawerPending onClose={onClose} error={error} />;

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
        canReconcile && !s.isClosed ? (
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
        ) : null
      }
    >
      <InfoGrid
        items={[
          { label: m().factory, value: name(s.factory) },
          ...(s.customer ? [{ label: m().customer, value: name(s.customer) }] : []),
        ]}
      />
      <div className="ds-tbl short" style={{ marginTop: 10 }}>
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
                <td className={`num${r.unexplained !== 0 ? ' ds-neg' : ''}`}>{r.unexplained}</td>
                {canReconcile && !s.isClosed && (
                  <td>
                    {r.unexplained !== 0 && (
                      <button
                        type="button"
                        className="ds-btn ghost sm"
                        onClick={() => setRecording(r.itemId)}
                      >
                        {m().recordVariance}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {recording && (
        <div className="ds-form" style={{ marginTop: 12 }}>
          <label className="ds-fsel">
            <span>{m().reason}</span>
            <select
              className="ds-input"
              value={reason}
              onChange={(e) => setReason(e.target.value as VarianceReason)}
            >
              {REASONS.map((r) => (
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

function NewSeries({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const name = useName();
  const { data: tree } = useTree('true');
  const { data: customers } = useCustomers();
  const [factoryId, setFactoryId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!factoryId) return;
    setSaving(true);
    try {
      await openSeries({ factoryId, customerId: customerId || null });
      notifyOk(m().openSeries);
      await qc.invalidateQueries({ queryKey: ['series'] });
      onClose();
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <SideDrawer
      open
      onClose={onClose}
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
          onChange={(e) => setFactoryId(e.target.value)}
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
        <span>
          {m().customer} ({S.ds.m.optional})
        </span>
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
    </SideDrawer>
  );
}
