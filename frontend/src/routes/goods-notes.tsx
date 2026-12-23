import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Attachments } from '../components/attachments';
import { Can } from '../components/can';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { PaperDrawer, usePaperCols } from '../components/fabric-paper';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { PageHeader } from '../components/page-header';
import { Pager } from '../components/pager';
import { S } from '../i18n';
import { paperTotal, usePapers, type GoodsNote } from '../lib/fabric';
import { formatEgp } from '../lib/format';
import { useTree } from '../lib/master-data';
import { useName } from '../lib/name';
import { useStatusMap } from '../lib/statuses';

const t = S.cyc;

interface Kind {
  path: 'customer-returns' | 'scrap';
  type: 'CUSTOMER_RETURN' | 'SCRAP';
  keys: 'customer_returns' | 'scrap';
}
const RETURNS: Kind = {
  path: 'customer-returns',
  type: 'CUSTOMER_RETURN',
  keys: 'customer_returns',
};
const SCRAP: Kind = { path: 'scrap', type: 'SCRAP', keys: 'scrap' };

/** مرتجعات العملاء: goods customers brought back. */
export const CustomerReturnsRoute = () => (
  <GoodsNotes kind={RETURNS} title={t.pages.returns} newLabel={t.ret.new} />
);
/** الهالك: goods written off. */
export const ScrapRoute = () => (
  <GoodsNotes kind={SCRAP} title={t.pages.scrap} newLabel={t.scr.new} />
);

function GoodsNotes({
  kind,
  title,
  newLabel,
}: {
  kind: Kind;
  title: readonly string[];
  newLabel: string;
}) {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const name = useName();
  const status = useStatusMap();
  const { data: tree } = useTree('true');
  const [open, setOpen] = useState<string | null>(null);
  const isReturn = kind.type === 'CUSTOMER_RETURN';
  const { data, isLoading, error } = usePapers<GoodsNote>(kind.path, {
    status: f.get('status'),
    factoryId: f.get('factoryId'),
    page: Number(f.get('page') || 1),
  });
  const own: Col<GoodsNote>[] = [
    ...(isReturn
      ? [
          {
            id: 'customer',
            header: S.fab.m.customer,
            cell: (r: GoodsNote) => name(r.customer),
          },
          {
            id: 'issue',
            header: t.ret.issue,
            cell: (r: GoodsNote) => <Ltr>{r.issue?.docNo ?? '—'}</Ltr>,
          },
        ]
      : []),
    { id: 'total', header: S.fab.m.total, num: true, cell: paperTotal },
  ];
  const cols = usePaperCols<GoodsNote>(kind.type, own);
  return (
    <>
      <PageHeader
        title={title[0]}
        subtitle={title[1]}
        actions={
          <Can perm={`${kind.keys}.create`}>
            <button
              type="button"
              className="ds-btn primary"
              onClick={() => navigate(`/${kind.path}/new`)}
            >
              {newLabel}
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
            options: ['PENDING_APPROVAL', 'POSTED', 'REJECTED'].map((s) => ({
              value: s,
              label: status(kind.type, s).label,
            })),
          },
          {
            key: 'factoryId',
            label: S.fab.m.factory,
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
      <Pager total={data?.total ?? 0} />
      {open && (
        <PaperDrawer<GoodsNote>
          path={kind.path}
          type={kind.type}
          id={open}
          onClose={() => setOpen(null)}
          approveKey={`${kind.keys}.approve`}
          pdfKey={[`${kind.keys}.create`, `${kind.keys}.approve`, `${kind.keys}.view`]}
          reasons={isReturn ? t.returnReason : t.scrapReason}
          facts={(d) => [
            ...(isReturn
              ? [
                  { label: S.fab.m.customer, value: name(d.customer) },
                  { label: t.ret.issue, value: <Ltr>{d.issue?.docNo ?? '—'}</Ltr> },
                ]
              : []),
          ]}
        >
          {(d) => (
            <>
              <NoteValue value={d.value} />
              {isReturn && <p className="ds-muted">{t.ret.invoiceNote}</p>}
              {!isReturn && d.status === 'PENDING_APPROVAL' && (
                <p className="ds-muted">{t.scr.photoNeeded}</p>
              )}
              <Attachments
                documentId={d.id}
                addKeys={[`${kind.keys}.create`]}
                scope={{ factoryId: d.factoryId, warehouseId: d.warehouseId }}
              />
            </>
          )}
        </PaperDrawer>
      )}
    </>
  );
}

/** Nothing at all for those who may not see prices: the server leaves the values out. */
function NoteValue({ value }: { value: GoodsNote['value'] }) {
  const items = [
    ...(value?.salesValueEgp != null
      ? [{ label: t.ret.salesValue, value: formatEgp(Number(value.salesValueEgp)) }]
      : []),
    ...(value?.costValueEgp != null
      ? [{ label: t.ret.costValue, value: formatEgp(Number(value.costValueEgp)) }]
      : []),
  ];
  return items.length ? <InfoGrid items={items} /> : null;
}
