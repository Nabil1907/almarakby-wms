import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { S } from '../i18n';
import { formatNumber } from '../lib/format';
import { loadErrorText } from './load-error';

export interface Col<T> {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Numeric columns are aligned to the end with tabular digits. */
  num?: boolean;
  /** What the column sorts by (default: no sorting on that column). */
  sortValue?: (row: T) => string | number;
}

export interface DataTableProps<T> {
  columns: Col<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** A row opens its drawer on click and on Enter. */
  onOpen?: (row: T) => void;
  loading?: boolean;
  /** Group rows (.grp): rows with the same key sit under one header row. */
  groupBy?: { key: (row: T) => string; label: (key: string, rows: T[]) => ReactNode };
  /** A total row (.sumr): cell content per column id. */
  totals?: Record<string, ReactNode>;
  short?: boolean;
  empty?: ReactNode;
  /** The request failed: say why instead of "no results". */
  error?: unknown;
  /** Initial sort */
  initialSort?: { id: string; desc?: boolean };
}

const collator = new Intl.Collator('ar', { numeric: true });

/** Sticky header, click a header to sort (▲/▼), rows open a drawer, count under the table. */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onOpen,
  loading,
  groupBy,
  totals,
  short,
  empty,
  error,
  initialSort,
}: DataTableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>(
    initialSort ? [{ id: initialSort.id, desc: !!initialSort.desc }] : [],
  );

  const defs = useMemo<ColumnDef<T>[]>(
    () =>
      columns.map((c) => ({
        id: c.id,
        header: c.header,
        accessorFn: (row: T) => (c.sortValue ? c.sortValue(row) : ''),
        enableSorting: !!c.sortValue,
        sortingFn: (a, b, id) => {
          const x = a.getValue(id) as string | number;
          const y = b.getValue(id) as string | number;
          return typeof x === 'number' && typeof y === 'number'
            ? x - y
            : collator.compare(String(x), String(y));
        },
      })),
    [columns],
  );

  const table = useReactTable({
    data: rows,
    columns: defs,
    state: { sorting },
    onSortingChange: setSorting,
    sortDescFirst: false,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const sorted = table.getRowModel().rows;
  const cellById = new Map(columns.map((c) => [c.id, c.cell]));
  const numById = new Map(columns.map((c) => [c.id, !!c.num]));

  const body = (() => {
    if (loading)
      return Array.from({ length: 5 }, (_, i) => (
        <tr key={`sk${i}`} aria-hidden>
          {columns.map((c) => (
            <td key={c.id}>
              <span className="ds-skel" />
            </td>
          ))}
        </tr>
      ));
    if (error)
      return (
        <tr>
          <td colSpan={columns.length} role="alert" style={{ textAlign: 'center', padding: 24 }}>
            {loadErrorText(error)}
          </td>
        </tr>
      );
    if (rows.length === 0)
      return (
        <tr>
          <td
            colSpan={columns.length}
            className="ds-muted"
            style={{ textAlign: 'center', padding: 24 }}
          >
            {empty ?? S.ds.emptyRows}
          </td>
        </tr>
      );
    const renderRow = (r: (typeof sorted)[number]) => (
      <tr
        key={rowKey(r.original)}
        data-row={onOpen ? '' : undefined}
        tabIndex={onOpen ? 0 : undefined}
        onClick={onOpen ? () => onOpen(r.original) : undefined}
        onKeyDown={onOpen ? (e) => e.key === 'Enter' && onOpen(r.original) : undefined}
      >
        {r.getVisibleCells().map((cell) => (
          <td key={cell.id} className={numById.get(cell.column.id) ? 'num' : undefined}>
            {/* Called, not mounted as a component: a new `columns` must not rebuild every checkbox. */}
            {cellById.get(cell.column.id)?.(r.original)}
          </td>
        ))}
      </tr>
    );
    if (!groupBy) return sorted.map(renderRow);
    const groups = new Map<string, typeof sorted>();
    for (const r of sorted) {
      const k = groupBy.key(r.original);
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    return [...groups].map(([k, rs]) => (
      <Fragment key={k}>
        <tr className="grp">
          <td colSpan={columns.length}>
            {groupBy.label(
              k,
              rs.map((r) => r.original),
            )}
          </td>
        </tr>
        {rs.map(renderRow)}
      </Fragment>
    ));
  })();

  return (
    <>
      <div className={`ds-tbl${short ? ' short' : ''}`}>
        <table>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => {
                  const sortable = h.column.getCanSort();
                  const dir = h.column.getIsSorted();
                  return (
                    <th
                      key={h.id}
                      className={numById.get(h.column.id) ? 'num' : undefined}
                      data-sortable={sortable ? '' : undefined}
                      aria-sort={
                        dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined
                      }
                      tabIndex={sortable ? 0 : undefined}
                      onClick={sortable ? h.column.getToggleSortingHandler() : undefined}
                      onKeyDown={
                        sortable ? (e) => e.key === 'Enter' && h.column.toggleSorting() : undefined
                      }
                    >
                      {flexRender(h.column.columnDef.header, h.getContext())}
                      {dir === 'asc' && (
                        <IconChevronUp size={12} aria-label="▲" style={{ marginInlineStart: 4 }} />
                      )}
                      {dir === 'desc' && (
                        <IconChevronDown
                          size={12}
                          aria-label="▼"
                          style={{ marginInlineStart: 4 }}
                        />
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {body}
            {totals && !loading && rows.length > 0 && (
              <tr className="sumr">
                {columns.map((c) => (
                  <td key={c.id} className={c.num ? 'num' : undefined}>
                    {totals[c.id] ?? ''}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!loading && !error && (
        <div className="ds-count">{S.ds.records(formatNumber(rows.length))}</div>
      )}
    </>
  );
}
