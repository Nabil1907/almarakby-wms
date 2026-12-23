import { IconChecks, IconClipboardList, IconArrowsExchange, IconReceipt } from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import { Can } from '../../components/can';
import { Ltr } from '../../components/doc-no';
import { DataTable, type Col } from '../../components/data-table';
import { EmptyState } from '../../components/empty-state';
import { ItemCell } from '../../components/item-cell';
import { KpiCard, KpiRow } from '../../components/kpi';
import { PageHeader } from '../../components/page-header';
import { S } from '../../i18n';
import { useAuth } from '../../lib/auth-store';
import { formatDateTime, formatEgp, formatNumber } from '../../lib/format';
import { useName } from '../../lib/name';
import { useAnyPermission, usePermission } from '../../lib/permissions';
import { useLang } from '../../lib/lang';
import { useMyTasks } from '../../lib/receipts';
import { useStockSummary } from '../../lib/stock';
import * as M from '../../mock/data';
import { MoveTypeLabel } from './parts';
import { Signed, buildMoves, usePrices, type MockMove } from './shared';

const TASK_ICON = { diff: IconChecks, count: IconClipboardList, transfer: IconArrowsExchange, sale: IconReceipt, price: IconReceipt, deliver: IconReceipt, confirm: IconChecks };

/** Real `/me/tasks` rows (receipts, for now) adapted to the dashboard's task row shape. */
function useReceiptTasks(lang: 'ar' | 'en'): M.MockTask[] {
  const { data } = useMyTasks();
  return (data ?? []).map((t) => ({
    id: `${t.type}-${t.documentId}`,
    icon: 'confirm' as const,
    title: lang === 'en' ? t.titleEn : t.titleAr,
    place: t.docNo,
    at: new Date(t.since).getTime(),
    value: t.value ? Number(t.value) : undefined,
    doc: '/receipts',
  }));
}

/** Greeting → KPIs → "مطلوب منك دلوقتي" → "آخر الحركات" (screens 02, 15, 21, 34, 36). */
export function DashboardRoute() {
  const { user } = useAuth();
  const name = useName();
  const lang = useLang();
  const navigate = useNavigate();
  const canDecide = useAnyPermission(['series.reconcile', 'transfers.approve', 'counts.approve', 'receipts.decide_shortage']);
  const prices = usePrices();
  const canStock = usePermission('stock.view');
  const { data: summary } = useStockSummary(canStock);
  const moves = buildMoves().slice(0, 8);
  const receiptTasks = useReceiptTasks(lang);
  const otherTasks = canDecide ? M.buildTasks().filter((t) => t.icon !== 'diff') : [];
  const tasks = [...receiptTasks, ...otherTasks].sort((a, b) => a.at - b.at);

  const taskCols: Col<M.MockTask>[] = [
    {
      id: 'title',
      header: S.ds.cols.required,
      sortValue: (t) => t.title,
      cell: (t) => {
        const I = TASK_ICON[t.icon];
        return (
          <span className="ds-cell">
            <I size={18} aria-hidden />
            <b>{t.title}</b>
          </span>
        );
      },
    },
    { id: 'place', header: S.ds.cols.place, cell: (t) => t.place, sortValue: (t) => t.place },
    { id: 'at', header: S.ds.cols.since, cell: (t) => formatDateTime(t.at), sortValue: (t) => t.at },
    ...(prices
      ? [{ id: 'value', header: S.ds.cols.value, num: true, cell: (t: M.MockTask) => (t.value ? formatEgp(t.value) : ''), sortValue: (t: M.MockTask) => t.value ?? 0 } as Col<M.MockTask>]
      : []),
    { id: 'go', header: '', cell: () => <span className="ds-go">{S.ds.open} ‹</span> },
  ];
  const moveCols: Col<MockMove>[] = [
    { id: 'at', header: S.ds.cols.date, cell: (m) => formatDateTime(m.at), sortValue: (m) => m.at },
    { id: 'type', header: S.ds.cols.type, cell: (m) => <MoveTypeLabel t={m.type} /> },
    { id: 'doc', header: S.ds.cols.doc, cell: (m) => <Ltr>{m.doc}</Ltr> },
    { id: 'item', header: S.ds.cols.item, cell: (m) => <ItemCell name={M.itemName(m.code)} hex={M.itemHex(m.code)} kind={M.itemKind(m.code)} /> },
    { id: 'wh', header: S.ds.cols.warehouse, cell: (m) => M.whFull(m.wh) },
    { id: 'qty', header: S.ds.cols.qty, num: true, cell: (m) => <Signed value={m.qty} unit={M.baseOf(m.code)?.unit} />, sortValue: (m) => m.qty },
    { id: 'party', header: S.ds.cols.party, cell: (m) => m.party },
  ];

  return (
    <>
      <PageHeader
        title={S.ds.hello(name(user))}
        subtitle={user?.username}
        actions={
          <>
            <Can perm="receipts.create">
              <button type="button" className="ds-btn primary" onClick={() => navigate('/receipts/new')}>
                {S.ds.m.newReceipt}
              </button>
            </Can>
            <Can perm="orders.create">
              <button type="button" className="ds-btn primary" onClick={() => navigate('/sales/new')}>
                {S.ds.m.newSale}
              </button>
            </Can>
            <Can perm="transfers.create">
              <button type="button" className="ds-btn" onClick={() => navigate('/transfers/new')}>
                {S.ds.m.newTransfer}
              </button>
            </Can>
            <Can perm="counts.create">
              <button type="button" className="ds-btn" onClick={() => navigate('/counts/new')}>
                {S.ds.m.newCount}
              </button>
            </Can>
          </>
        }
      />
      <KpiRow>
        {(summary?.factoryValues ?? []).filter((v) => v.value !== undefined && v.value !== null).map((v) => (
          <KpiCard key={v.factoryId} label={S.stk.dash.factoryValue(name(v))} value={formatEgp(Number(v.value))} to="/stock" />
        ))}
        {summary && <KpiCard label={S.stk.dash.openRolls} value={formatNumber(summary.openRolls)} note={formatNumber(Number(summary.openRollsLength))} to="/rolls" />}
        {canDecide && <KpiCard label={S.ds.dash.waitingDecision} value={formatNumber(tasks.length)} tone="hot" to="/approvals" />}
        {summary && <KpiCard label={S.stk.dash.belowMin} value={formatNumber(summary.belowMinCount)} tone="warn" to="/stock?belowMin=true" />}
      </KpiRow>
      <section className="ds-sec">
        <h2>{S.ds.tasksNow}</h2>
        {tasks.length === 0 ? (
          <EmptyState>{S.ds.emptyTasks}</EmptyState>
        ) : (
          <DataTable columns={taskCols} rows={tasks} rowKey={(t) => t.id} onOpen={(t) => navigate(t.doc)} short />
        )}
      </section>
      <section className="ds-sec">
        <div className="ds-sech">
          <h2>{S.ds.lastMoves}</h2>
          <button type="button" className="ds-btn ghost sm" onClick={() => navigate('/moves')}>
            {S.ds.allMoves} ‹
          </button>
        </div>
        <DataTable columns={moveCols} rows={moves} rowKey={(m) => m.id} />
      </section>
      <p className="ds-muted ds-small">{S.ds.mockNote}</p>
    </>
  );
}
