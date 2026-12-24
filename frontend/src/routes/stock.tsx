import { useMemo, useState } from 'react';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { ItemCell, Swatch } from '../components/item-cell';
import { KpiCard, KpiRow } from '../components/kpi';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { RollChips } from '../components/roll-drawer';
import { useRollScan } from '../components/roll-scan';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { ItemEditorsLocations } from './items-locations';
import { useItemDetail } from '../components/item-editors';
import { stockValue, unpricedNote } from '../components/stock-value';
import { S } from '../i18n';
import { formatDateTime, formatNumber, formatQty } from '../lib/format';
import { useCategories, useTree } from '../lib/master-data';
import { ownerLabel } from '../lib/item-owner';
import { useName } from '../lib/name';
import {
  moveTypeLabel,
  itemKind,
  originText,
  useRefName,
  useStock,
  useStockItem,
  type MoveRow,
  type StockRow,
} from '../lib/stock';

const t = () => S.stk;
const PAGE = 50;

const hasValue = (v: unknown) => v !== undefined && v !== null;
const rowKey = (r: StockRow) => r.itemId ?? r.baseId ?? r.code;

/** الرصيد والقيمة: KPIs (value only when the API sends it), filters, one row per item or per base. */
export function StockRoute() {
  const f = useUrlFilters();
  const name = useName();
  const refName = useRefName();
  const { data: cats } = useCategories();
  const { data: tree } = useTree('true');
  const [open, setOpen] = useState<StockRow | null>(null);
  const page = Number(f.get('page') || 1);
  const params = {
    q: f.get('q'),
    factoryId: f.get('factoryId'),
    warehouseId: f.get('warehouseId'),
    categoryId: f.get('categoryId'),
    belowMin: f.get('belowMin'),
    groupBy: f.get('view') === 'base' ? 'base' : undefined,
    page,
  };
  const { data, isLoading, error } = useStock(params);
  const rows = data?.items ?? [];
  const factories = tree?.factories ?? [];
  const warehouses = factories
    .filter((x) => !f.get('factoryId') || x.id === f.get('factoryId'))
    .flatMap((x) =>
      x.warehouses.map((w) => ({
        value: w.id,
        label: f.get('factoryId') ? name(w) : `${name(x)} · ${name(w)}`,
      })),
    );
  const showValue =
    rows.some((r) => hasValue(r.value)) ||
    (data?.factoryValues ?? []).some((v) => hasValue(v.value));

  const cols: Col<StockRow>[] = [
    {
      id: 'code',
      header: t().cols.code,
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
      sortValue: (r) => refName(r),
      cell: (r) => (
        <ItemCell
          name={refName(r)}
          owner={ownerLabel(r)}
          hex={r.colorHex ?? '#8a93a3'}
          kind={itemKind(r.category.code)}
        />
      ),
    },
    { id: 'type', header: t().cols.type, cell: (r) => name(r.category) },
    { id: 'origin', header: t().cols.origin, cell: (r) => originText(r.origin) },
    {
      id: 'bal',
      header: t().cols.balance,
      num: true,
      sortValue: (r) => Number(r.balance),
      cell: (r) => (
        <>
          <b>{formatQty(r.balance)}</b> <small>{name(r.unit)}</small>
        </>
      ),
    },
    {
      id: 'rolls',
      header: t().cols.rolls,
      num: true,
      sortValue: (r) => r.rollCount,
      cell: (r) =>
        r.category.code === 'FABRIC' || r.category.code === 'LINING' || r.rollCount > 0
          ? formatNumber(r.rollCount)
          : '',
    },
    {
      id: 'min',
      header: t().cols.min,
      num: true,
      sortValue: (r) => Number(r.minQty ?? 0),
      cell: (r) => (r.minQty != null ? formatNumber(r.minQty) : ''),
    },
    ...(showValue
      ? [
          {
            id: 'val',
            header: t().cols.value,
            num: true,
            sortValue: (r: StockRow) => Number(r.value ?? 0),
            cell: (r: StockRow) => (hasValue(r.value) ? stockValue(r.value, r.valueComplete) : ''),
          } as Col<StockRow>,
        ]
      : []),
    {
      id: 'flag',
      header: '',
      cell: (r) => (r.belowMin ? <StatusChip tone="warn" label={t().underMin} /> : null),
    },
  ];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const shown = (data?.factoryValues ?? []).reduce((a, v) => a + Number(v.value ?? 0), 0);
  return (
    <>
      <PageHeader title={t().pages.stock[0]} subtitle={t().pages.stock[1]} />
      {showValue && (
        <KpiRow>
          {(data?.factoryValues ?? [])
            .filter((v) => hasValue(v.value))
            .map((v) => (
              <KpiCard
                key={v.factoryId}
                label={name(v)}
                value={stockValue(v.value, v.valueComplete)}
                note={unpricedNote(v.unpricedItems)}
              />
            ))}
          <KpiCard
            label={t().shownValue}
            value={stockValue(
              shown,
              (data?.factoryValues ?? []).every((v) => v.valueComplete !== false),
            )}
            note={t().nItems(formatNumber(total))}
          />
        </KpiRow>
      )}
      <FilterToolbar
        searchPlaceholder={t().searchStock}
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
            options: warehouses,
          },
          {
            key: 'categoryId',
            label: t().category,
            allLabel: t().allCategories,
            options: (cats ?? []).map((c) => ({ value: c.id, label: name(c) })),
          },
          {
            key: 'belowMin',
            label: t().underMin,
            allLabel: S.ds.all,
            options: [{ value: 'true', label: t().belowMinOnly }],
          },
          {
            key: 'view',
            label: t().view,
            allLabel: t().viewEach,
            options: [{ value: 'base', label: t().viewBase }],
          },
        ]}
      />
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={rowKey}
        loading={isLoading}
        error={error}
        onOpen={setOpen}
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
      {open &&
        (open.kind === 'base' ? (
          <BaseDrawer row={open} onClose={() => setOpen(null)} />
        ) : (
          <ItemDrawer id={open.itemId!} onClose={() => setOpen(null)} />
        ))}
    </>
  );
}

/** One item: balance per warehouse, open rolls, last movements; managers edit its locations here. */
function ItemDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const name = useName();
  const refName = useRefName();
  const { openRoll } = useRollScan();
  const { data, error } = useStockItem(id);
  const { data: detail } = useItemDetail(id);
  if (!data) return <DrawerPending onClose={onClose} error={error} />;
  const { item } = data;
  const showValue = data.balances.some((b) => hasValue(b.value));
  const unit = name(item.unit);
  return (
    <SideDrawer
      wide
      open
      onClose={onClose}
      title={refName(item)}
      subtitle={
        <>
          <Ltr>{item.code}</Ltr> · {name(item.category)}
          {item.origin ? ` · ${originText(item.origin)}` : ''}
        </>
      }
    >
      <h3>{t().drawer.balances}</h3>
      <div className="ds-tbl">
        <table>
          <thead>
            <tr>
              <th>{t().cols.warehouse}</th>
              <th className="num">{t().cols.balance}</th>
              <th className="num">{t().cols.rolls}</th>
              {showValue && <th className="num">{t().cols.value}</th>}
            </tr>
          </thead>
          <tbody>
            {data.balances.map((b) => (
              <tr key={`${b.warehouseId}-${b.ownerCustomer ? 'c' : 'o'}`}>
                <td>
                  {name(b.warehouse)}
                  {b.ownerCustomer && (
                    <small className="ds-muted">
                      <br />
                      {t().drawer.customerMaterial}: {name(b.ownerCustomer)}
                    </small>
                  )}
                </td>
                <td className="num">
                  <b>{formatQty(b.qty)}</b> <small>{unit}</small>
                </td>
                <td className="num">{formatNumber(b.rollCount)}</td>
                {showValue && (
                  <td className="num">
                    {hasValue(b.value) ? stockValue(b.value, b.valueComplete) : ''}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {detail && <ItemEditorsLocations item={detail} />}
      <h3>{t().drawer.openRolls}</h3>
      {data.openRolls.length === 0 ? (
        <p className="ds-muted">{t().drawer.noRolls}</p>
      ) : (
        <div className="ds-tbl">
          <table>
            <thead>
              <tr>
                <th>{t().cols.roll}</th>
                <th>{t().cols.lot}</th>
                <th>{t().cols.warehouse}</th>
                <th className="num">{t().cols.remaining}</th>
                <th>{t().cols.status}</th>
              </tr>
            </thead>
            <tbody>
              {data.openRolls.map((r) => (
                <tr
                  key={r.id}
                  tabIndex={0}
                  style={{ cursor: 'pointer' }}
                  onClick={() => openRoll(r.id)}
                  onKeyDown={(e) => e.key === 'Enter' && openRoll(r.id)}
                >
                  <td>
                    <b>
                      <Ltr>{r.code}</Ltr>
                    </b>
                  </td>
                  <td>{r.lot ? <Ltr>{r.lot}</Ltr> : ''}</td>
                  <td>{name(r.warehouse)}</td>
                  <td className="num">{formatQty(r.remainingLength)}</td>
                  <td>
                    <RollChips roll={r} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3>{t().drawer.lastMoves}</h3>
      <MovesList moves={data.movements} />
    </SideDrawer>
  );
}

export function MovesList({ moves }: { moves: MoveRow[] }) {
  const name = useName();
  if (moves.length === 0) return <p className="ds-muted">{t().drawer.noMoves}</p>;
  return (
    <div className="ds-tbl">
      <table>
        <thead>
          <tr>
            <th>{t().cols.date}</th>
            <th>{t().cols.type}</th>
            <th>{t().cols.doc}</th>
            <th>{t().cols.warehouse}</th>
            <th className="num">{t().cols.qty}</th>
          </tr>
        </thead>
        <tbody>
          {moves.map((m) => (
            <tr key={m.id}>
              <td>{formatDateTime(m.occurredAt)}</td>
              <td>{moveTypeLabel(m.type)}</td>
              <td>
                <Ltr>{m.document.docNo ?? ''}</Ltr>
              </td>
              <td>{name(m.warehouse)}</td>
              <td className="num">
                <b className={Number(m.qty) < 0 ? 'ds-neg' : 'ds-pos'}>
                  <Ltr>
                    {Number(m.qty) > 0 ? '+' : ''}
                    {formatQty(m.qty)}
                  </Ltr>
                </b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A base row: every color with its balance (the same filters as the page). */
function BaseDrawer({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const f = useUrlFilters();
  const name = useName();
  const refName = useRefName();
  const [item, setItem] = useState<string | null>(null);
  const { data } = useStock({
    q: row.code,
    factoryId: f.get('factoryId'),
    warehouseId: f.get('warehouseId'),
    pageSize: 200,
  });
  const colors = useMemo(
    () => (data?.items ?? []).filter((r) => r.kind === 'item' && r.code.startsWith(`${row.code}-`)),
    [data, row.code],
  );
  const showValue = colors.some((r) => hasValue(r.value));
  return (
    <>
      <SideDrawer
        wide
        open
        onClose={onClose}
        title={name(row)}
        subtitle={
          <>
            <Ltr>{row.code}</Ltr> · {name(row.category)}
            {row.origin ? ` · ${originText(row.origin)}` : ''}
          </>
        }
      >
        <InfoGrid
          items={[
            {
              label: t().cols.balance,
              value: (
                <b>
                  {formatQty(row.balance)} {name(row.unit)}
                </b>
              ),
            },
            { label: t().cols.variants, value: formatNumber(row.variants ?? colors.length) },
            { label: t().cols.rolls, value: formatNumber(row.rollCount) },
            ...(hasValue(row.value)
              ? [{ label: t().cols.value, value: stockValue(row.value, row.valueComplete) }]
              : []),
          ]}
        />
        <h3>{t().drawer.colors}</h3>
        <div className="ds-tbl">
          <table>
            <thead>
              <tr>
                <th>{t().cols.code}</th>
                <th>{t().cols.variants}</th>
                <th className="num">{t().cols.balance}</th>
                <th className="num">{t().cols.rolls}</th>
                {showValue && <th className="num">{t().cols.value}</th>}
              </tr>
            </thead>
            <tbody>
              {colors.map((r) => (
                <tr
                  key={r.code}
                  tabIndex={0}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setItem(r.itemId ?? null)}
                  onKeyDown={(e) => e.key === 'Enter' && setItem(r.itemId ?? null)}
                >
                  <td>
                    <b>
                      <Ltr>{r.code}</Ltr>
                    </b>
                  </td>
                  <td>
                    <span className="ds-cell">
                      <Swatch hex={r.colorHex ?? '#8a93a3'} kind={itemKind(r.category.code)} />
                      {refName(r)}
                    </span>
                  </td>
                  <td className="num">
                    <b>{formatQty(r.balance)}</b>
                  </td>
                  <td className="num">{formatNumber(r.rollCount)}</td>
                  {showValue && (
                    <td className="num">
                      {hasValue(r.value) ? stockValue(r.value, r.valueComplete) : ''}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SideDrawer>
      {item && <ItemDrawer id={item} onClose={() => setItem(null)} />}
    </>
  );
}
