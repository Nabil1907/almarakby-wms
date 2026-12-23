import { useQuery } from '@tanstack/react-query';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { ItemCell } from '../components/item-cell';
import { PageHeader } from '../components/page-header';
import { RollChips } from '../components/roll-drawer';
import { useRollScan } from '../components/roll-scan';
import { S } from '../i18n';
import { api } from '../lib/api';
import { formatNumber, formatQty } from '../lib/format';
import { qs, useTree, usePaged, type ItemRow, type Party } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { itemKind, useRefName, useRolls, type RollRow } from '../lib/stock';

const t = () => S.stk;
const STATUSES = ['AVAILABLE', 'IN_TRANSIT', 'SOLD', 'CONSUMED', 'LOST', 'EMPTY'] as const;
const PAGE = 50;

/** الأتواب: search by code or lot, filters, status chips; a row opens the roll drawer. */
export function RollsRoute() {
  const f = useUrlFilters();
  const name = useName();
  const refName = useRefName();
  const itemName = useItemName();
  const { openRoll } = useRollScan();
  const { data: tree } = useTree('true');
  const { data: items } = useQuery({
    queryKey: ['md', 'items-filter'],
    queryFn: () => api<{ items: ItemRow[] }>(`/items${qs({ pageSize: 200 })}`),
  });
  const { data: customers } = usePaged<Party>('customers-filter', '/customers', { pageSize: 100 });
  const page = Number(f.get('page') || 1);
  const { data, isLoading, error } = useRolls({
    q: f.get('q'),
    itemId: f.get('itemId'),
    warehouseId: f.get('warehouseId'),
    status: f.get('status'),
    remnant: f.get('remnant'),
    lengthPending: f.get('lengthPending'),
    owner: f.get('owner'),
    page,
  });
  const warehouses = (tree?.factories ?? []).flatMap((x) => x.warehouses);
  const cols: Col<RollRow>[] = [
    {
      id: 'code',
      header: t().cols.roll,
      sortValue: (r) => r.code,
      cell: (r) => (
        <b>
          <Ltr>{r.code}</Ltr>
        </b>
      ),
    },
    {
      id: 'item',
      header: t().cols.item,
      sortValue: (r) => refName(r.item),
      cell: (r) => (
        <ItemCell
          name={refName(r.item)}
          hex={r.item.colorHex ?? '#8a93a3'}
          kind={itemKind(r.item.category.code)}
        />
      ),
    },
    { id: 'lot', header: t().cols.lot, cell: (r) => (r.lot ? <Ltr>{r.lot}</Ltr> : '') },
    {
      id: 'wh',
      header: t().cols.warehouse,
      cell: (r) => (
        <>
          {name(r.warehouse)}
          {r.ownerCustomer && (
            <small className="ds-muted">
              <br />
              {t().drawer.customerMaterial}: {name(r.ownerCustomer)}
            </small>
          )}
        </>
      ),
    },
    {
      id: 'rem',
      header: t().cols.remaining,
      num: true,
      sortValue: (r) => Number(r.remainingLength),
      cell: (r) =>
        r.lengthPending ? (
          <>
            <b>{formatQty(r.weightKg ?? 0)}</b> <small>{S.cyc.kg.kg}</small>
          </>
        ) : (
          <>
            <b>{formatQty(r.remainingLength)}</b> <small>{name(r.item.unit)}</small>
          </>
        ),
    },
    {
      id: 'orig',
      header: t().cols.original,
      num: true,
      sortValue: (r) => Number(r.originalLength),
      cell: (r) => (r.lengthPending ? '—' : formatQty(r.originalLength)),
    },
    { id: 'st', header: t().cols.status, cell: (r) => <RollChips roll={r} /> },
  ];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  return (
    <>
      <PageHeader title={t().pages.rolls[0]} subtitle={t().pages.rolls[1]} />
      <FilterToolbar
        searchPlaceholder={t().searchRolls}
        filters={[
          {
            key: 'warehouseId',
            label: t().warehouse,
            allLabel: t().allWarehouses,
            options: warehouses.map((w) => ({ value: w.id, label: name(w) })),
          },
          {
            key: 'itemId',
            label: t().cols.item,
            allLabel: S.ds.all,
            options: (items?.items ?? []).map((i) => ({
              value: i.id,
              label: `${i.code} · ${itemName(i)}`,
            })),
          },
          {
            key: 'status',
            label: t().status,
            allLabel: t().allStatuses,
            options: STATUSES.map((s) => ({ value: s, label: t().rollStatus[s] })),
          },
          {
            key: 'remnant',
            label: t().remnantFilter,
            allLabel: S.ds.all,
            options: [{ value: 'true', label: t().remnant }],
          },
          {
            key: 'lengthPending',
            label: S.cyc.kg.length,
            allLabel: S.ds.all,
            options: [{ value: 'true', label: S.cyc.kg.onlyPending }],
          },
          {
            key: 'owner',
            label: t().owner,
            allLabel: t().ownerAny,
            options: [
              { value: 'none', label: t().ownerCompany },
              ...(customers?.items ?? []).map((c) => ({ value: c.id, label: name(c) })),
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
        onOpen={(r) => openRoll(r.id)}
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
    </>
  );
}
