import { useNavigate } from 'react-router-dom';
import { Can } from '../components/can';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { EmptyState } from '../components/empty-state';
import { KpiCard, KpiRow } from '../components/kpi';
import { useMoveCols } from '../components/move-cols';
import { PageHeader } from '../components/page-header';
import { stockValue, unpricedNote } from '../components/stock-value';
import { S } from '../i18n';
import { useAuth } from '../lib/auth-store';
import { formatDateTime, formatNumber } from '../lib/format';
import { useName } from '../lib/name';
import { useAnyPermission, usePermission, useScopes } from '../lib/permissions';
import { useMyTasks, type MyTask } from '../lib/receipts';
import { useMoves, useStockSummary } from '../lib/stock';
import { taskKey, taskRoute, taskTitle } from '../lib/tasks';

/** Greeting → KPIs → "مطلوب منك دلوقتي" → "آخر الحركات" (screens 02, 15, 21, 34, 36). */
export function DashboardRoute() {
  const { user } = useAuth();
  const name = useName();
  const navigate = useNavigate();
  const { data: scopes } = useScopes();
  const { data: summary } = useStockSummary(usePermission('stock.view'));
  const { data: tasks, isLoading: tasksLoading, error: tasksError } = useMyTasks();
  const canMoves = useAnyPermission(['reports.view', 'stock.view']);
  const {
    data: moves,
    isLoading: movesLoading,
    error: movesError,
  } = useMoves({ page: 1, pageSize: 8 }, canMoves);
  const moveCols = useMoveCols();

  const taskCols: Col<MyTask>[] = [
    {
      id: 'title',
      header: S.ds.cols.required,
      sortValue: (t) => taskTitle(t),
      cell: (t) => <b>{taskTitle(t)}</b>,
    },
    { id: 'doc', header: S.ds.cols.doc, cell: (t) => <Ltr>{t.docNo}</Ltr> },
    {
      id: 'factory',
      header: S.ds.m.factory,
      cell: (t) => name(scopes?.factories.find((f) => f.id === t.factoryId)),
    },
    {
      id: 'at',
      header: S.ds.cols.since,
      cell: (t) => formatDateTime(t.since),
      sortValue: (t) => t.since,
    },
    { id: 'go', header: '', cell: () => <span className="ds-go">{S.ds.open} ‹</span> },
  ];

  return (
    <>
      <PageHeader
        title={S.ds.hello(name(user))}
        subtitle={user?.username}
        actions={
          <>
            <Can perm="receipts.create">
              <button
                type="button"
                className="ds-btn primary"
                onClick={() => navigate('/receipts/new')}
              >
                {S.ds.m.newReceipt}
              </button>
            </Can>
            <Can perm="orders.create">
              <button
                type="button"
                className="ds-btn primary"
                onClick={() => navigate('/orders?new=1')}
              >
                {S.fin.m.newOrder}
              </button>
            </Can>
            <Can perm="transfers.create">
              <button type="button" className="ds-btn" onClick={() => navigate('/transfers/new')}>
                {S.ds.m.newTransfer}
              </button>
            </Can>
          </>
        }
      />
      <KpiRow>
        {(summary?.factoryValues ?? [])
          .filter((v) => v.value !== undefined && v.value !== null)
          .map((v) => (
            <KpiCard
              key={v.factoryId}
              label={S.stk.dash.factoryValue(name(v))}
              value={stockValue(v.value, v.valueComplete)}
              note={unpricedNote(v.unpricedItems)}
              to="/stock"
            />
          ))}
        {summary && (
          <KpiCard
            label={S.stk.dash.openRolls}
            value={formatNumber(summary.openRolls)}
            note={formatNumber(Number(summary.openRollsLength))}
            to="/rolls"
          />
        )}
        {tasks && (
          <KpiCard
            label={S.ds.dash.waitingDecision}
            value={formatNumber(tasks.length)}
            tone="hot"
            to="/approvals"
          />
        )}
        {summary && (
          <KpiCard
            label={S.stk.dash.belowMin}
            value={formatNumber(summary.belowMinCount)}
            tone="warn"
            to="/stock?belowMin=true"
          />
        )}
      </KpiRow>
      <section className="ds-sec">
        <h2>{S.ds.tasksNow}</h2>
        {tasks?.length === 0 ? (
          <EmptyState>{S.ds.emptyTasks}</EmptyState>
        ) : (
          <DataTable
            columns={taskCols}
            rows={tasks ?? []}
            rowKey={taskKey}
            loading={tasksLoading}
            error={tasksError}
            onOpen={(t) => navigate(taskRoute(t.type))}
            short
          />
        )}
      </section>
      {canMoves && (
        <section className="ds-sec">
          <div className="ds-sech">
            <h2>{S.ds.lastMoves}</h2>
            <button type="button" className="ds-btn ghost sm" onClick={() => navigate('/moves')}>
              {S.ds.allMoves} ‹
            </button>
          </div>
          <DataTable
            columns={moveCols}
            rows={moves?.items ?? []}
            rowKey={(m) => m.id}
            loading={movesLoading}
            error={movesError}
          />
        </section>
      )}
    </>
  );
}
