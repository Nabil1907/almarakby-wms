import { useState } from 'react';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { ItemCell } from '../components/item-cell';
import { PageHeader } from '../components/page-header';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import { formatDateTime, formatNumber, formatQty } from '../lib/format';
import { useTree } from '../lib/master-data';
import { useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import {
  MOVE_TONE,
  docTypeLabel,
  fetchBlob,
  itemKind,
  moveTypeLabel,
  openBlob,
  useMoves,
  useRefName,
  type DocRef,
  type MoveRow,
} from '../lib/stock';
import { MovesList } from './stock';

const t = () => S.stk;
const PAGE = 50;
const TYPES = Object.keys(MOVE_TONE);

/** سجل الحركة: the ledger, green for in and red for out; a row opens its document summary. */
export function MovesRoute() {
  const f = useUrlFilters();
  const name = useName();
  const refName = useRefName();
  const { data: tree } = useTree('true');
  const canExport = usePermission('export.excel');
  const [doc, setDoc] = useState<DocRef | null>(null);
  const page = Number(f.get('page') || 1);
  const params = {
    q: f.get('q'),
    warehouseId: f.get('warehouseId'),
    factoryId: f.get('factoryId'),
    type: f.get('type'),
    page,
  };
  const { data, isLoading, error } = useMoves(params);
  const docId = f.get('doc');
  const factories = tree?.factories ?? [];
  const warehouses = factories
    .filter((x) => !f.get('factoryId') || x.id === f.get('factoryId'))
    .flatMap((x) => x.warehouses);
  const cols: Col<MoveRow>[] = [
    {
      id: 'at',
      header: t().cols.date,
      sortValue: (m) => m.occurredAt,
      cell: (m) => formatDateTime(m.occurredAt),
    },
    {
      id: 'type',
      header: t().cols.type,
      cell: (m) => <StatusChip tone={MOVE_TONE[m.type] ?? 'muted'} label={moveTypeLabel(m.type)} />,
    },
    { id: 'doc', header: t().cols.doc, cell: (m) => <Ltr>{m.document.docNo ?? ''}</Ltr> },
    {
      id: 'item',
      header: t().cols.item,
      sortValue: (m) => refName(m.item),
      cell: (m) => (
        <ItemCell
          name={refName(m.item)}
          hex={m.item.colorHex ?? '#8a93a3'}
          kind={itemKind(m.item.category.code)}
        />
      ),
    },
    { id: 'wh', header: t().cols.warehouse, cell: (m) => name(m.warehouse) },
    {
      id: 'qty',
      header: t().cols.qty,
      num: true,
      sortValue: (m) => Number(m.qty),
      cell: (m) => (
        <>
          <small>{name(m.unit)} </small>
          <b className={Number(m.qty) < 0 ? 'ds-neg' : 'ds-pos'}>
            <Ltr>
              {Number(m.qty) > 0 ? '+' : ''}
              {formatQty(m.qty)}
            </Ltr>
          </b>
        </>
      ),
    },
    {
      id: 'party',
      header: t().cols.party,
      cell: (m) => (m.party ? name(m.party) : m.ownerCustomer ? name(m.ownerCustomer) : ''),
    },
    { id: 'user', header: t().cols.user, cell: (m) => name(m.user) },
  ];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const exportXlsx = async () => {
    const q = new URLSearchParams(
      Object.entries(params)
        .filter(([k, v]) => v && k !== 'page')
        .map(([k, v]) => [k, String(v)]),
    );
    q.set('export', 'xlsx');
    openBlob(await fetchBlob(`/moves?${q}`), 'moves.xlsx');
    notifyOk(S.ds.exportXlsx);
  };
  return (
    <>
      <PageHeader title={t().pages.moves[0]} subtitle={t().pages.moves[1]} />
      <FilterToolbar
        searchPlaceholder={t().searchMoves}
        onExport={canExport ? () => void exportXlsx() : undefined}
        filters={[
          {
            key: 'factoryId',
            label: t().factory,
            allLabel: t().allFactories,
            options: factories.map((x) => ({ value: x.id, label: name(x) })),
          },
          {
            key: 'warehouseId',
            label: t().warehouse,
            allLabel: t().allWarehouses,
            options: warehouses.map((w) => ({ value: w.id, label: name(w) })),
          },
          {
            key: 'type',
            label: t().cols.type,
            allLabel: S.ds.all,
            options: TYPES.map((v) => ({ value: v, label: moveTypeLabel(v) })),
          },
        ]}
      />
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(m) => m.id}
        loading={isLoading}
        error={error}
        onOpen={(m) => setDoc(m.document)}
      />
      {pages > 1 && (
        <div className="ds-row" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button
            type="button"
            className="ds-btn sm ghost"
            disabled={page <= 1}
            onClick={() => f.set('page', String(page - 1))}
          >
            ‹
          </button>
          <span className="ds-muted">
            {formatNumber(page)} / {formatNumber(pages)}
          </span>
          <button
            type="button"
            className="ds-btn sm ghost"
            disabled={page >= pages}
            onClick={() => f.set('page', String(page + 1))}
          >
            ›
          </button>
        </div>
      )}
      {(doc || docId) && (
        <DocSummary
          doc={doc}
          id={doc?.id ?? docId!}
          onClose={() => {
            setDoc(null);
            f.set('doc', '');
          }}
        />
      )}
    </>
  );
}

/** A read-only summary of a document and its movements, until the document modules bring their own screens. */
function DocSummary({ doc, id, onClose }: { doc: DocRef | null; id: string; onClose: () => void }) {
  const { data } = useMoves({ documentId: id, pageSize: 200 });
  const first = data?.items[0]?.document ?? doc;
  return (
    <SideDrawer
      wide
      open
      onClose={onClose}
      title={
        first ? (
          <>
            {docTypeLabel(first.type)} <Ltr>{first.docNo ?? ''}</Ltr>
          </>
        ) : (
          t().drawer.docSummary
        )
      }
      chip={first && <StatusChip type={first.type} status={first.status} />}
    >
      {first && (
        <InfoGrid
          items={[
            { label: t().cols.doc, value: <Ltr>{first.docNo ?? ''}</Ltr> },
            { label: t().cols.type, value: docTypeLabel(first.type) },
            { label: t().cols.qty, value: formatNumber(data?.total ?? 0) },
          ]}
        />
      )}
      <h3>{t().drawer.docMoves}</h3>
      <MovesList moves={data?.items ?? []} />
    </SideDrawer>
  );
}
