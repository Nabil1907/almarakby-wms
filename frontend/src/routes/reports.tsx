import { IconPrinter } from '@tabler/icons-react';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters, type FilterDef } from '../components/filter-toolbar';
import { PageHeader } from '../components/page-header';
import { S } from '../i18n';
import { formatDate, formatMoney, formatNumber, formatQty } from '../lib/format';
import { useLang } from '../lib/lang';
import { useTree } from '../lib/master-data';
import { useName } from '../lib/name';
import { usePermission } from '../lib/permissions';
import {
  reportQuery,
  useReport,
  useReportList,
  type ReportColumn,
  type ReportRow,
} from '../lib/reports';
import { fetchBlob, openBlob } from '../lib/stock';

const NUMBERS = ['qty', 'int', 'money'];
const DAYS = ['30', '60', '90', '180', '365'];

/** التقارير: one page for all of them. The server says which columns and filters each one has. */
export function ReportsRoute() {
  const f = useUrlFilters();
  const lang = useLang();
  const name = useName();
  const t = S.rep;
  const canExport = usePermission('export.excel');
  const { data: list, error: listError } = useReportList();
  const { data: tree } = useTree('true');
  const report = list?.find((r) => r.key === f.get('report')) ?? list?.[0];
  const has = (x: string) => !!report?.filters.includes(x as never);
  const factories = tree?.factories ?? [];
  const warehouses = factories
    .filter((x) => !f.get('factoryId') || x.id === f.get('factoryId'))
    .flatMap((x) => x.warehouses);
  // A filter left over from another report is not sent, and not shown either.
  const params: Record<string, string> = {
    factoryId: has('factory') ? f.get('factoryId') : '',
    warehouseId:
      has('warehouse') && warehouses.some((w) => w.id === f.get('warehouseId'))
        ? f.get('warehouseId')
        : '',
    from: has('dates') ? f.get('from') : '',
    to: has('dates') ? f.get('to') : '',
    days: has('days') ? f.get('days') || '90' : '',
    q: has('search') ? f.get('q') : '',
  };
  const { data, isLoading, error } = useReport(report?.key, params);

  const cell = (c: ReportColumn, r: ReportRow) => {
    if (c.type === 'name') return r[`${c.key}${lang === 'en' ? 'En' : 'Ar'}`] ?? '—';
    const v = r[c.key];
    if (v == null) return '—';
    if (c.type === 'code') return <Ltr>{v}</Ltr>;
    if (c.type === 'date') return formatDate(`${v}T12:00:00Z`);
    if (c.type === 'money') return formatMoney(v);
    return <Ltr>{c.type === 'int' ? formatNumber(v) : formatQty(v)}</Ltr>;
  };
  const columns: Col<ReportRow>[] = (data?.columns ?? []).map((c) => ({
    id: c.key,
    header: c[lang],
    num: NUMBERS.includes(c.type),
    cell: (r) => cell(c, r),
    sortValue: (r) =>
      NUMBERS.includes(c.type)
        ? Number(r[c.key] ?? 0)
        : (r[c.type === 'name' ? `${c.key}${lang === 'en' ? 'En' : 'Ar'}` : c.key] ?? ''),
  }));
  const totals =
    data?.rows.length && Object.keys(data.totals).length
      ? {
          [data.columns[0].key]: t.total,
          ...Object.fromEntries(
            data.columns.filter((c) => c.total).map((c) => [c.key, cell(c, data.totals)]),
          ),
        }
      : undefined;

  const filters: FilterDef[] = [
    ...(has('factory')
      ? [
          {
            key: 'factoryId',
            label: S.stk.factory,
            allLabel: S.stk.allFactories,
            options: factories.map((x) => ({ value: x.id, label: name(x) })),
          },
        ]
      : []),
    ...(has('warehouse')
      ? [
          {
            key: 'warehouseId',
            label: S.stk.warehouse,
            allLabel: S.stk.allWarehouses,
            options: warehouses.map((w) => ({ value: w.id, label: name(w) })),
          },
        ]
      : []),
  ];
  /** What was chosen, for the printed page, where the filters themselves are not shown. */
  const chosen = [
    ...filters.map((x) => x.options.find((o) => o.value === params[x.key])?.label),
    params.from && `${t.from} ${formatDate(`${params.from}T12:00:00Z`)}`,
    params.to && `${t.to} ${formatDate(`${params.to}T12:00:00Z`)}`,
    params.days && t.idleFor(formatNumber(params.days)),
    params.q,
  ].filter(Boolean);

  const exportXlsx = async () =>
    openBlob(
      await fetchBlob(`/reports/${report!.key}/xlsx${reportQuery({ ...params, lang })}`),
      `${report!.key}.xlsx`,
    );

  return (
    <div className="ds-report">
      <PageHeader
        title={report ? report[lang] : t.title}
        subtitle={report ? (lang === 'en' ? report.noteEn : report.noteAr) : ''}
        actions={
          <button type="button" className="ds-btn ghost ds-noprint" onClick={() => window.print()}>
            <IconPrinter size={16} aria-hidden /> {t.print}
          </button>
        }
      />
      <p className="ds-printonly">
        {[...chosen, `${t.printedAt} ${formatDate(new Date())}`].join(' · ')}
      </p>
      <div className="ds-noprint">
        <FilterToolbar
          searchKey={has('search') ? 'q' : null}
          searchPlaceholder={t.search}
          filters={filters}
          onExport={canExport && report ? () => void exportXlsx() : undefined}
        >
          {has('dates') &&
            (['from', 'to'] as const).map((k) => (
              <label key={k} className="ds-fsel">
                <span>{t[k]}</span>
                <input
                  type="date"
                  className="ds-input"
                  value={f.get(k)}
                  onChange={(e) => f.set(k, e.target.value)}
                />
              </label>
            ))}
          {has('days') && (
            <label className="ds-fsel">
              <span>{t.idle}</span>
              <select
                className="ds-input"
                value={params.days}
                onChange={(e) => f.set('days', e.target.value)}
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {t.days(formatNumber(d))}
                  </option>
                ))}
              </select>
            </label>
          )}
        </FilterToolbar>
        <div className="ds-row ds-report-tabs" role="tablist" aria-label={t.title}>
          {list?.map((r) => (
            <button
              key={r.key}
              type="button"
              role="tab"
              aria-selected={r.key === report?.key}
              className={`ds-btn sm ${r.key === report?.key ? 'primary' : 'ghost'}`}
              onClick={() => f.set('report', r.key)}
            >
              {r[lang]}
            </button>
          ))}
        </div>
      </div>
      {data?.truncated && <p role="alert">{t.truncated(formatNumber(data.rows.length))}</p>}
      <DataTable
        // Sorting belongs to one report's columns.
        key={report?.key}
        columns={columns}
        rows={data?.rows ?? []}
        rowKey={(r) => String(data?.rows.indexOf(r))}
        loading={isLoading || (!list && !listError)}
        error={error ?? listError}
        totals={totals}
      />
    </div>
  );
}
