import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { PaperDrawer, useFabricRefresh, usePaperCols } from '../components/fabric-paper';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { ItemCell } from '../components/item-cell';
import { KpiCard, KpiRow } from '../components/kpi';
import { PageHeader } from '../components/page-header';
import { ItemPicker } from '../components/pickers';
import { SideDrawer } from '../components/side-drawer';
import { S } from '../i18n';
import { createPaper, paperTotal, usePapers, useUnclassified, type Paper } from '../lib/fabric';
import { useOpenDoc } from '../lib/open-doc';
import { formatNumber, formatQty } from '../lib/format';
import { ownerLabel } from '../lib/item-owner';
import { useTree, type ItemRow } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { useAnyPermission } from '../lib/permissions';
import { itemKind, useRefName, useRolls, type RollRow } from '../lib/stock';

const t = S.fab;
const m = S.fab.m;

/** قماش غير مصنّف: rolls whose owner is not known, and the requests that give them a right code. */
export function UnclassifiedRoute() {
  const f = useUrlFilters();
  const papers = f.get('tab') === 'papers';
  const { data: total } = useUnclassified();
  return (
    <>
      <PageHeader title={t.pages.unclassified[0]} subtitle={t.pages.unclassified[1]} />
      {total && (
        <KpiRow>
          <KpiCard label={m.unknownRolls} value={formatNumber(total.rolls)} />
          <KpiCard label={m.unknownLength} value={formatQty(total.totalLength)} />
        </KpiRow>
      )}
      <div className="ds-tabs" role="tablist">
        {[false, true].map((p) => (
          <button
            key={String(p)}
            type="button"
            role="tab"
            aria-selected={papers === p}
            className={papers === p ? 'on' : ''}
            onClick={() => f.set('tab', p ? 'papers' : '')}
          >
            {p ? m.tabPapers : m.tabRolls}
          </button>
        ))}
      </div>
      {papers ? <Requests /> : <Rolls />}
    </>
  );
}

function Rolls() {
  const f = useUrlFilters();
  const name = useName();
  const refName = useRefName();
  const mayAsk = useAnyPermission(['stock.reclassify']);
  const { data: tree } = useTree('true');
  const [picked, setPicked] = useState<RollRow[]>([]);
  const [classifying, setClassifying] = useState(false);
  const { data, isLoading, error } = useRolls({
    owner: 'unknown',
    status: 'AVAILABLE',
    q: f.get('q'),
    warehouseId: f.get('warehouseId'),
    pageSize: 200,
  });
  const toggle = (r: RollRow) =>
    setPicked((p) => (p.some((x) => x.id === r.id) ? p.filter((x) => x.id !== r.id) : [...p, r]));
  const oneStore = new Set(picked.map((r) => r.warehouseId)).size <= 1;
  const cols: Col<RollRow>[] = [
    ...(mayAsk
      ? [
          {
            id: 'pick',
            header: '',
            cell: (r: RollRow) => (
              <input
                type="checkbox"
                aria-label={r.code}
                checked={picked.some((x) => x.id === r.id)}
                onChange={() => toggle(r)}
              />
            ),
          },
        ]
      : []),
    {
      id: 'code',
      header: S.stk.cols.roll,
      sortValue: (r) => r.code,
      cell: (r) => (
        <b>
          <Ltr>{r.code}</Ltr>
        </b>
      ),
    },
    {
      id: 'item',
      header: m.item,
      sortValue: (r) => refName(r.item),
      cell: (r) => (
        <ItemCell
          name={refName(r.item)}
          code={r.item.code}
          hex={r.item.colorHex ?? '#8a93a3'}
          kind={itemKind(r.item.category.code)}
        />
      ),
    },
    { id: 'lot', header: m.lot, cell: (r) => (r.lot ? <Ltr>{r.lot}</Ltr> : '') },
    { id: 'wh', header: m.warehouse, cell: (r) => name(r.warehouse) },
    {
      id: 'len',
      header: m.length,
      num: true,
      sortValue: (r) => Number(r.remainingLength),
      cell: (r) => `${formatQty(r.remainingLength)} ${name(r.item.unit)}`,
    },
  ];
  return (
    <>
      <FilterToolbar
        searchPlaceholder={S.stk.searchRolls}
        filters={[
          {
            key: 'warehouseId',
            label: m.warehouse,
            options: (tree?.factories ?? []).flatMap((x) =>
              x.warehouses.map((w) => ({ value: w.id, label: `${name(w)} · ${name(x)}` })),
            ),
          },
        ]}
      >
        {picked.length > 0 && (
          <>
            <span>{m.picked(formatNumber(picked.length))}</span>
            <button
              type="button"
              className="ds-btn primary"
              disabled={!oneStore}
              onClick={() => setClassifying(true)}
            >
              {m.classify}
            </button>
            {!oneStore && <small className="ds-neg">{m.oneStore}</small>}
          </>
        )}
      </FilterToolbar>
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
      />
      {classifying && (
        <Classify
          rolls={picked}
          onClose={() => setClassifying(false)}
          onSaved={() => {
            setClassifying(false);
            setPicked([]);
            f.set('tab', 'papers');
          }}
        />
      )}
    </>
  );
}

function Classify({
  rolls,
  onClose,
  onSaved,
}: {
  rolls: RollRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const itemName = useItemName();
  const refName = useRefName();
  const refresh = useFabricRefresh();
  const [to, setTo] = useState<ItemRow | null>(null);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () =>
      createPaper<Paper>('reclassifications', {
        factoryId: rolls[0].factoryId,
        warehouseId: rolls[0].warehouseId,
        lines: rolls.map((r) => ({ fromItemId: r.itemId, toItemId: to!.id, rollId: r.id, reason })),
      }),
    onSuccess: async (doc) => {
      notifyOk(`${doc.docNo}: ${doc.status === 'PENDING_APPROVAL' ? m.sentForApproval : m.saved}`);
      await refresh();
      onSaved();
    },
  });
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={m.classify}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={save.isPending || !to}
          onClick={() => save.mutate()}
        >
          {m.save}
        </button>
      }
    >
      {rolls.map((r) => (
        <div key={r.id} className="ds-small" style={{ marginBottom: 4 }}>
          <Ltr>{r.code}</Ltr> · {refName(r.item)} · {formatQty(r.remainingLength)}
        </div>
      ))}
      <div className="ds-lbl" style={{ marginTop: 12 }}>
        {m.toItem}
        <ItemPicker trackingMode="ROLL" placeholder={m.pickItem} onPick={setTo} />
      </div>
      {to && (
        <ItemCell
          name={itemName(to)}
          code={to.code}
          owner={ownerLabel(to)}
          hex={to.colorHex ?? '#8a93a3'}
          kind={itemKind(to.base.category.code)}
        />
      )}
      <label className="ds-lbl" style={{ marginTop: 12 }}>
        {`${m.reason} (${m.optional})`}
        <input className="ds-input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
    </SideDrawer>
  );
}

function Requests() {
  const [open, setOpen] = useOpenDoc();
  const { data, isLoading, error } = usePapers('reclassifications', {});
  const cols = usePaperCols<Paper>('RECLASSIFICATION', [
    {
      id: 'rolls',
      header: m.rolls,
      num: true,
      cell: (r) => formatNumber(r.lines.reduce((n, l) => n + l.rolls.length, 0)),
    },
    {
      id: 'total',
      header: m.total,
      num: true,
      cell: (r) => paperTotal(r),
    },
  ]);
  return (
    <>
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onOpen={(r) => setOpen(r.id)}
      />
      {open && (
        <PaperDrawer<Paper>
          path="reclassifications"
          type="RECLASSIFICATION"
          id={open}
          onClose={() => setOpen(null)}
          pdfKey={['stock.reclassify', 'stock.opening_balance.post']}
          approveKey="stock.opening_balance.post"
        />
      )}
    </>
  );
}
