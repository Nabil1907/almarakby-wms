import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApproveRejectBar } from '../components/approve-reject-bar';
import { Can } from '../components/can';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { Field, FormPage } from '../components/form-page';
import { InfoGrid } from '../components/info-grid';
import { ItemCell } from '../components/item-cell';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { Pager } from '../components/pager';
import { WarehousePicker } from '../components/pickers';
import { PrintButton } from '../components/print-button';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import {
  cancelCount,
  decideCount,
  openCount,
  recount,
  useCount,
  useCountRefresh,
  useCounts,
  type CountHead,
  type CountLine,
  type CountRoll,
} from '../lib/counts';
import { formatDateTime, formatEgp, formatNumber, formatQty } from '../lib/format';
import { ownerLabel } from '../lib/item-owner';
import { useCategories, useTree } from '../lib/master-data';
import { useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import { useStatusMap } from '../lib/statuses';
import { itemKind, useRefName } from '../lib/stock';
import { joinList } from '../lib/lang';
import { useOpenDoc } from '../lib/open-doc';

const t = S.cyc;
const c = S.cyc.count;

/** الجرد: every count, open ones first to continue and submitted ones to decide. */
export function CountsRoute() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const name = useName();
  const status = useStatusMap();
  const { data: tree } = useTree('true');
  const [open, setOpen] = useOpenDoc();
  const page = Number(f.get('page') || 1);
  const { data, isLoading, error } = useCounts({
    status: f.get('status'),
    warehouseId: f.get('warehouseId'),
    page,
  });
  const cols: Col<CountHead>[] = [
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
    {
      id: 'wh',
      header: S.ds.cols.warehouse,
      cell: (r) => (
        <>
          {name(r.warehouse)}
          <br />
          <small>{name(r.factory)}</small>
        </>
      ),
    },
    { id: 'cat', header: S.ds.category, cell: (r) => name(r.category) || c.allCategories },
    { id: 'by', header: S.fab.m.by, cell: (r) => name(r.createdBy) },
    {
      id: 'st',
      header: S.ds.cols.status,
      cell: (r) => <StatusChip type="COUNT" status={r.status} />,
    },
  ];
  return (
    <>
      <PageHeader
        title={t.pages.counts[0]}
        subtitle={t.pages.counts[1]}
        actions={
          <Can perm="counts.create">
            <button
              type="button"
              className="ds-btn primary"
              onClick={() => navigate('/counts/new')}
            >
              {c.new}
            </button>
          </Can>
        }
      />
      <FilterToolbar
        searchKey={null}
        filters={[
          {
            key: 'status',
            label: S.ds.cols.status,
            options: ['DRAFT', 'PENDING_APPROVAL', 'POSTED', 'REJECTED', 'CANCELLED'].map((s) => ({
              value: s,
              label: status('COUNT', s).label,
            })),
          },
          {
            key: 'warehouseId',
            label: S.ds.cols.warehouse,
            options: (tree?.factories ?? [])
              .flatMap((x) => x.warehouses)
              .map((w) => ({ value: w.id, label: name(w) })),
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
      <Pager total={data?.total ?? 0} />
      {open && <CountDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const nonZero = (v: string | undefined) => !!v && Number(v) !== 0;

function CountDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const navigate = useNavigate();
  const name = useName();
  const refresh = useCountRefresh();
  const { data: doc, error } = useCount(id);
  const at = doc && { factoryId: doc.factory.id, warehouseId: doc.warehouse.id };
  const mayDecide = usePermission('counts.approve', at);
  const mayCount = usePermission('counts.create', at);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<'recount' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const act = useMutation({
    mutationFn: ({ run }: { run: () => Promise<unknown>; ok: string }) => run(),
    onSuccess: async (r, { ok }) => {
      const skipped = (r as { skippedRolls?: string[] } | undefined)?.skippedRolls ?? [];
      notifyOk(skipped.length ? c.skipped(joinList(skipped)) : ok);
      await refresh();
    },
  });
  if (!doc) return <DrawerPending onClose={onClose} error={error} />;
  const waiting = doc.status === 'PENDING_APPROVAL';
  const drafting = doc.status === 'DRAFT';
  const rows =
    doc.seesSystem && !all
      ? doc.lines.filter((l) => nonZero(l.difference) || hasDiff(l))
      : doc.lines;
  return (
    <>
      <SideDrawer
        wide
        open
        onClose={onClose}
        title={doc.docNo}
        chip={<StatusChip type="COUNT" status={doc.status} />}
        footer={
          <>
            <PrintButton
              path={`/counts/${id}/pdf`}
              fileName={doc.docNo}
              perms={['counts.create', 'counts.approve', 'counts.view_system_qty']}
            />
            {drafting && mayCount && (
              <button
                type="button"
                className="ds-btn primary"
                onClick={() => navigate(`/counts/${id}`)}
              >
                {c.open}
              </button>
            )}
            {drafting && (mayCount || mayDecide) && (
              <button type="button" className="ds-btn ghost" onClick={() => setAsking('cancel')}>
                {c.cancel}
              </button>
            )}
            {waiting && mayDecide && (
              <>
                <ApproveRejectBar
                  busy={act.isPending}
                  approveLabel={c.approve}
                  onApprove={() =>
                    act.mutate({
                      run: () => decideCount(id, { decision: 'APPROVED' }),
                      ok: c.approved,
                    })
                  }
                  onReject={(why) =>
                    act.mutate({
                      run: () => decideCount(id, { decision: 'REJECTED', reason: why }),
                      ok: S.ds.reject,
                    })
                  }
                />
                <button type="button" className="ds-btn ghost" onClick={() => setAsking('recount')}>
                  {c.recount}
                </button>
              </>
            )}
          </>
        }
      >
        <InfoGrid
          items={[
            {
              label: S.ds.cols.warehouse,
              value: `${name(doc.warehouse)} · ${name(doc.factory)}`,
            },
            { label: S.ds.category, value: name(doc.category) || c.allCategories },
            { label: S.ds.cols.date, value: formatDateTime(doc.createdAt) },
            { label: S.fab.m.by, value: name(doc.createdBy) },
            { label: c.round, value: formatNumber(doc.round) },
            ...(doc.notes ? [{ label: S.fab.m.notes, value: doc.notes }] : []),
            ...(doc.approval?.reason
              ? [{ label: S.ds.rejectReason, value: doc.approval.reason }]
              : []),
          ]}
        />
        {waiting && mayDecide && <p className="ds-warnline">{c.approveNote}</p>}
        {doc.seesSystem && (
          <label className="ds-row" style={{ margin: '10px 0' }}>
            <input type="checkbox" checked={!all} onChange={(e) => setAll(!e.target.checked)} />
            {c.onlyDiffs}
          </label>
        )}
        {drafting ? null : rows.length === 0 ? (
          <p className="ds-muted">{c.noDiff}</p>
        ) : (
          <CountLines lines={rows} seesSystem={doc.seesSystem} onlyDiffs={doc.seesSystem && !all} />
        )}
      </SideDrawer>
      <ConfirmDialog
        open={asking === 'recount'}
        onClose={() => setAsking(null)}
        title={c.recount}
        danger={false}
        ready={reason.trim().length >= 3}
        confirmLabel={c.recount}
        message={
          <>
            {c.recountWhy}
            <textarea
              className="ds-input"
              rows={3}
              aria-label={S.fab.m.reason}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </>
        }
        onConfirm={() => act.mutate({ run: () => recount(id, reason.trim()), ok: c.recount })}
      />
      <ConfirmDialog
        open={asking === 'cancel'}
        onClose={() => setAsking(null)}
        title={c.cancel}
        message={c.cancelWhy}
        confirmLabel={c.cancel}
        onConfirm={() => act.mutate({ run: () => cancelCount(id), ok: c.cancel })}
      />
    </>
  );
}

/** One roll longer and one shorter by the same length: no difference on the line, but two to look at. */
const hasDiff = (l: CountLine) => l.rolls.some(rollShows);
/** A missing roll without a length yet differs too, though it moves no metres. */
const rollShows = (r: CountRoll) => !r.moved && (nonZero(r.difference) || r.found === false);

function CountLines({
  lines,
  seesSystem,
  onlyDiffs,
}: {
  lines: CountLine[];
  seesSystem: boolean;
  onlyDiffs: boolean;
}) {
  const name = useName();
  const refName = useRefName();
  const hasValue = lines.some((l) => l.differenceValueEgp != null);
  const signed = (v: string | undefined) => (
    <span className={Number(v) < 0 ? 'ds-neg' : undefined}>
      <Ltr>{`${Number(v) > 0 ? '+' : ''}${formatQty(v ?? 0)}`}</Ltr>
    </span>
  );
  const counted = (l: CountLine) =>
    l.kind === 'QUANTITY'
      ? formatQty(l.countedQty ?? 0)
      : seesSystem
        ? formatQty(Number(l.systemQty) + Number(l.difference))
        : formatNumber(l.rolls.filter((r) => r.found).length);
  return (
    <div className="ds-tbl short">
      <table>
        <thead>
          <tr>
            <th>{S.ds.cols.item}</th>
            {seesSystem && <th className="num">{c.system}</th>}
            <th className="num">{c.counted}</th>
            {seesSystem && <th className="num">{c.difference}</th>}
            {hasValue && <th className="num">{c.value}</th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td>
                <ItemCell
                  name={refName(l.item)}
                  code={l.item.code}
                  owner={l.owner ? name(l.owner) : ownerLabel(l.item)}
                  hex={l.item.colorHex ?? '#8a93a3'}
                  kind={itemKind(l.item.category.code)}
                />
                {l.rolls
                  .filter((r) => !onlyDiffs || rollShows(r))
                  .map((r) => (
                    <div key={r.id} className="ds-small">
                      <Ltr>{r.code}</Ltr> ·{' '}
                      {r.moved ? (
                        c.moved
                      ) : r.found ? (
                        c.exists
                      ) : (
                        <b className="ds-neg">{c.missing}</b>
                      )}
                      {r.measuredLength && ` · ${formatQty(r.measuredLength)}`}
                      {nonZero(r.difference) && <> · {signed(r.difference)}</>}
                    </div>
                  ))}
              </td>
              {seesSystem && <td className="num">{formatQty(l.systemQty ?? 0)}</td>}
              <td className="num">
                <b>{counted(l)}</b>{' '}
                <small>{l.kind === 'ROLL' && !seesSystem ? S.ds.g.roll : name(l.item.unit)}</small>
              </td>
              {seesSystem && <td className="num">{signed(l.difference)}</td>}
              {hasValue && (
                <td className="num">
                  {l.differenceValueEgp != null ? formatEgp(Number(l.differenceValueEgp)) : '—'}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CountNewRoute() {
  const navigate = useNavigate();
  const name = useName();
  const refresh = useCountRefresh();
  const { data: categories } = useCategories();
  const [warehouseId, setWarehouseId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [notes, setNotes] = useState('');
  const start = useMutation({
    mutationFn: () =>
      openCount({
        warehouseId,
        ...(categoryId ? { categoryId } : {}),
        ...(notes.trim() ? { notes } : {}),
      }),
    onSuccess: async (doc) => {
      await refresh();
      navigate(`/counts/${doc.id}`, { replace: true });
    },
  });
  return (
    <>
      <PageHeader title={t.pages.countNew[0]} subtitle={t.pages.countNew[1]} />
      <FormPage
        lines={
          <div className="ds-three">
            <WarehousePicker
              label={S.ds.cols.warehouse}
              value={warehouseId}
              onChange={setWarehouseId}
            />
            <Field label={S.ds.category}>
              <select
                className="ds-input"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">{c.allCategories}</option>
                {(categories ?? []).map((x) => (
                  <option key={x.id} value={x.id}>
                    {name(x)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={`${S.fab.m.notes} (${S.fab.m.optional})`}>
              <input
                className="ds-input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
          </div>
        }
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={!warehouseId || start.isPending}
              onClick={() => start.mutate()}
            >
              {c.prepare}
            </button>
            <button type="button" className="ds-btn" onClick={() => navigate('/counts')}>
              {S.ds.cancel}
            </button>
          </>
        }
      />
    </>
  );
}
