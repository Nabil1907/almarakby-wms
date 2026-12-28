import { useState } from 'react';
import { DataTable, type Col } from '../../components/data-table';
import { useUrlFilters } from '../../components/filter-toolbar';
import { PageHeader } from '../../components/page-header';
import { StatusChip } from '../../components/status-chip';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
import { allows, usePermissions } from '../../lib/permissions';
import { useOutputSummary, type Share } from '../../lib/production-output';
import { LoadError } from '../../components/load-error';
import {
  stepGroups,
  useFactoriesFor,
  useStages,
  useWorkstations,
  workstationName,
  type Workstation,
} from '../../lib/production';
import { StagesTab } from './setup-stages';
import { SupervisorsTab } from './setup-supervisors';
import { WorkersTab } from './setup-workers';
import { WeekNav } from './week-nav';
import { WorkerDialog } from './worker-dialog';
import { WorkstationDrawer } from './workstation-drawer';

const t = S.prod.machines;
const TABS = ['machines', 'workers', 'supervisors', 'stages'] as const;

/** المكن والصنايعية: the machines for everyone who sees production, and the setup tabs beside them. */
export function MachinesRoute() {
  const { get, set } = useUrlFilters();
  const canSetup = useFactoriesFor('production.setup').length > 0;
  const tab = (canSetup && TABS.find((k) => k === get('tab'))) || 'machines';
  return (
    <>
      <PageHeader title={t.title} subtitle={t.sub} />
      {canSetup && (
        <div className="ds-tabs" role="tablist">
          {TABS.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              className={tab === k ? 'on' : ''}
              onClick={() => set('tab', k === 'machines' ? '' : k)}
            >
              {t.tabs[k]}
            </button>
          ))}
        </div>
      )}
      {tab === 'machines' && <MachinesTab canSetup={canSetup} />}
      {tab === 'workers' && <WorkersTab />}
      {tab === 'supervisors' && <SupervisorsTab />}
      {tab === 'stages' && <StagesTab />}
    </>
  );
}

function MachinesTab({ canSetup }: { canSetup: boolean }) {
  const name = useName();
  const { get, set } = useUrlFilters();
  const { data: stages } = useStages();
  const { data: machines, isLoading, error } = useWorkstations(canSetup ? 'all' : 'true');
  const factories = useFactoriesFor('production.view');
  const { data: made, error: madeError } = useOutputSummary(get('week') || undefined);
  const { data: mine } = usePermissions();
  const [open, setOpen] = useState<Workstation | 'new' | null>(null);
  const [staffing, setStaffing] = useState<Workstation | null>(null);
  const groups = stepGroups(stages);
  const group = groups.find((g) => g.key === get('group')) ?? groups[0];
  const rows = (machines ?? []).filter(
    (m) => m.step.stageId === group?.stage.id && m.step.part === group.part,
  );
  /** Who made how much on a machine, on the steps of this tab. */
  const sharesOf = (m: Workstation) =>
    (made?.shares ?? []).filter(
      (x) =>
        x.workstation.id === m.id &&
        x.step.stageId === group?.stage.id &&
        x.step.part === group.part,
    );
  const mayStaff = (m: Workstation) =>
    m.isActive && allows(mine, 'production.output', { factoryId: m.factoryId });
  const cols: Col<Workstation>[] = [
    {
      id: 'machine',
      header: t.machine,
      sortValue: workstationName,
      cell: (m) => <b>{workstationName(m)}</b>,
    },
    {
      id: 'step',
      header: t.step,
      sortValue: (m) => m.step.sortOrder,
      cell: (m) => name(m.step),
    },
    ...(factories.length > 1
      ? [
          {
            id: 'factory',
            header: t.factory,
            sortValue: (m: Workstation) => m.factoryId,
            cell: (m: Workstation) => name(factories.find((f) => f.id === m.factoryId)),
          },
        ]
      : []),
    {
      id: 'now',
      header: t.now,
      cell: (m) =>
        !m.isActive ? (
          <StatusChip tone="muted" label={t.stopped} />
        ) : m.worker ? (
          <b>{m.worker.name}</b>
        ) : (
          <span className="ds-muted">{t.nobody}</span>
        ),
    },
    ...(rows.some(mayStaff)
      ? [
          {
            id: 'change',
            header: '',
            cell: (m: Workstation) =>
              mayStaff(m) && (
                <button
                  type="button"
                  className="ds-btn"
                  aria-label={`${m.worker ? t.change : t.choose}: ${workstationName(m)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setStaffing(m);
                  }}
                  // Enter on the button is not Enter on the row.
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  {m.worker ? t.change : t.choose}
                </button>
              ),
          },
        ]
      : []),
    {
      id: 'made',
      header: t.made,
      num: true,
      sortValue: (m) => sumOf(sharesOf(m)),
      cell: (m) => <b>{sumOf(sharesOf(m))}</b>,
    },
    {
      id: 'who',
      header: t.who,
      cell: (m) => {
        const list = byWorker(sharesOf(m));
        return (
          <span className="ds-muted pw-wrap">
            {list.length > 0 ? list.map((w) => `${w.name} ${w.qty}`).join(S.prod.comma) : t.nothing}
          </span>
        );
      },
    },
  ];
  return (
    <>
      <div className="ds-toolbar">
        {groups.map((g) => (
          <button
            key={g.key}
            type="button"
            aria-pressed={g === group}
            className={`ds-chipbtn${g === group ? ' on' : ''}`}
            onClick={() => set('group', g.key)}
          >
            {g.label}
          </button>
        ))}
        {made && <WeekNav week={made.week} onChange={(w) => set('week', w)} />}
        {canSetup && (
          <button
            type="button"
            className="ds-btn primary ds-export"
            disabled={!group}
            onClick={() => setOpen('new')}
          >
            {t.newMachine}
          </button>
        )}
      </div>
      <div className="pw-all">
        <DataTable
          columns={cols}
          rows={rows}
          rowKey={(m) => m.id}
          loading={isLoading}
          error={error}
          empty={t.noMachines}
          onOpen={canSetup ? setOpen : undefined}
        />
      </div>
      {madeError ? (
        <LoadError error={madeError} />
      ) : (
        made && <WorkersMade shares={made.shares} isCurrent={made.week.isCurrent} />
      )}
      {staffing && (
        <WorkerDialog
          machine={staffing}
          step={name(staffing.step)}
          onClose={() => setStaffing(null)}
        />
      )}
      {open && group && (
        <WorkstationDrawer
          machine={open === 'new' ? null : open}
          groups={groups}
          group={group}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

const sumOf = (list: { qty: number }[]) => list.reduce((s, x) => s + x.qty, 0);
/** The shares of each craftsman together, the most first. */
function byWorker(shares: Share[]) {
  const out = new Map<string, { id: string; name: string; qty: number; shares: Share[] }>();
  for (const x of shares) {
    const w = out.get(x.worker.id) ?? { ...x.worker, qty: 0, shares: [] };
    out.set(w.id, { ...w, qty: w.qty + x.qty, shares: [...w.shares, x] });
  }
  return [...out.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'ar'));
}

/** PS-16: the whole week of each craftsman, on every machine and in every stage. */
function WorkersMade({ shares, isCurrent }: { shares: Share[]; isCurrent: boolean }) {
  const name = useName();
  return (
    <section className="pw-made pw-all">
      <h2>{t.byWorker(isCurrent)}</h2>
      <DataTable
        columns={[
          {
            id: 'worker',
            header: t.worker,
            sortValue: (w) => w.name,
            cell: (w) => <b>{w.name}</b>,
          },
          {
            id: 'total',
            header: t.total,
            num: true,
            sortValue: (w) => w.qty,
            cell: (w) => <b>{w.qty}</b>,
          },
          {
            id: 'on',
            header: t.workedOn,
            cell: (w) => (
              <span className="ds-muted pw-wrap">
                {w.shares
                  .map((x) => `${workstationName(x.workstation)} (${name(x.step)}) ${x.qty}`)
                  .join(S.prod.comma)}
              </span>
            ),
          },
        ]}
        rows={byWorker(shares)}
        rowKey={(w) => w.id}
        empty={t.nothing}
      />
    </section>
  );
}
