import { IconChevronLeft } from '@tabler/icons-react';
import { Link, useNavigate } from 'react-router-dom';
import { Can } from '../components/can';
import { DataTable } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { EmptyState } from '../components/empty-state';
import { KpiCard, KpiRow } from '../components/kpi';
import { LoadError } from '../components/load-error';
import { useMoveCols } from '../components/move-cols';
import { PageHeader } from '../components/page-header';
import { stockValue, unpricedNote } from '../components/stock-value';
import { S } from '../i18n';
import { useAuth } from '../lib/auth-store';
import { formatDate, formatDateTime, formatNumber } from '../lib/format';
import { useName } from '../lib/name';
import { useAnyPermission, usePermission, useScopes } from '../lib/permissions';
import { useBoard, type Board } from '../lib/production-board';
import { useMyTasks } from '../lib/receipts';
import { useMoves, useStockSummary } from '../lib/stock';
import { taskKey, taskLink, taskTitle } from '../lib/tasks';

/** The rest is one press away, on the approvals page. */
const SHOWN = 6;

const Forward = () => <IconChevronLeft size={16} className="ds-flip" aria-hidden />;

/** Pieces in every stage, the late ones in red. */
function ProductionNow({ board }: { board: Board }) {
  const name = useName();
  const rows = board.stages.map((s) => {
    const here = board.cards.filter((c) => c.stageId === s.id);
    return {
      s,
      qty: here.reduce((n, c) => n + c.qty + c.waiting, 0),
      late: here.some((c) => c.lateDays > 0),
    };
  });
  const most = Math.max(1, ...rows.map((r) => r.qty));
  return (
    <section className="ds-box">
      <div className="hd">
        <h2>{S.menu.line}</h2>
        <Link className="ds-more" to="/production">
          {S.menu.openBoard}
          <Forward />
        </Link>
      </div>
      <ul className="ds-lines">
        {rows.map((r) => (
          <li key={r.s.id} className={r.late ? 'late' : ''}>
            <span>{name(r.s)}</span>
            <span className="bar">
              <i style={{ width: `${(r.qty / most) * 100}%` }} />
            </span>
            <b>{formatNumber(r.qty)}</b>
          </li>
        ))}
      </ul>
      {rows.some((r) => r.late) && (
        <p className="ds-linenote">
          <span className="ds-latedot" />
          {S.menu.lineNote}
        </p>
      )}
    </section>
  );
}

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
  const { data: board } = useBoard(usePermission('production.view'));
  const cards = board?.cards ?? [];
  const late = cards.filter((c) => c.lateDays > 0).length;

  return (
    <>
      <PageHeader
        title={S.ds.hello(name(user))}
        subtitle={formatDate(new Date())}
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
              <button type="button" className="ds-btn" onClick={() => navigate('/orders?new=1')}>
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
            to="/approvals"
          />
        )}
        {summary && (
          <KpiCard
            label={S.stk.dash.belowMin}
            value={formatNumber(summary.belowMinCount)}
            tone={summary.belowMinCount ? 'warn' : undefined}
            to="/stock?belowMin=true"
          />
        )}
        {board?.stages && (
          <KpiCard
            label={S.menu.running}
            value={formatNumber(cards.reduce((n, c) => n + c.qty + c.waiting, 0))}
            note={S.menu.runningNote}
            to="/production"
          />
        )}
        {late > 0 && (
          <KpiCard
            label={S.menu.late}
            value={formatNumber(late)}
            note={S.menu.lateNote}
            tone="warn"
            to="/production?late=1"
          />
        )}
      </KpiRow>
      <div className="ds-two-up">
        <section className="ds-box main">
          <div className="hd">
            <h2>{S.ds.tasksNow}</h2>
            {!!tasks?.length && (
              <Link className="ds-more" to="/approvals">
                {S.menu.allApprovals(formatNumber(tasks.length))}
                <Forward />
              </Link>
            )}
          </div>
          {tasksError ? (
            <LoadError error={tasksError} />
          ) : tasks?.length === 0 ? (
            <EmptyState>{S.ds.emptyTasks}</EmptyState>
          ) : (
            <ul className="ds-todo" aria-busy={tasksLoading}>
              {(tasks ?? []).slice(0, SHOWN).map((t) => (
                <li key={taskKey(t)}>
                  <div>
                    <b>{taskTitle(t)}</b>
                    <small>
                      <Ltr>{t.docNo}</Ltr> ·{' '}
                      <span>{name(scopes?.factories.find((f) => f.id === t.factoryId))}</span> ·{' '}
                      {formatDateTime(t.since)}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="ds-btn"
                    aria-label={`${S.menu.review}: ${taskTitle(t)}`}
                    onClick={() => navigate(taskLink(t))}
                  >
                    {S.menu.review}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {board?.stages && <ProductionNow board={board} />}
      </div>
      {canMoves && (
        <section className="ds-sec">
          <div className="ds-sech">
            <h2>{S.ds.lastMoves}</h2>
            <Link className="ds-more" to="/moves">
              {S.ds.allMoves}
              <Forward />
            </Link>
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
