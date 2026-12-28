import { useState } from 'react';
import { DataTable, type Col } from '../../components/data-table';
import { useUrlFilters } from '../../components/filter-toolbar';
import { PageHeader } from '../../components/page-header';
import { StatusChip } from '../../components/status-chip';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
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
  const [open, setOpen] = useState<Workstation | 'new' | null>(null);
  const groups = stepGroups(stages);
  const group = groups.find((g) => g.key === get('group')) ?? groups[0];
  const rows = (machines ?? []).filter(
    (m) => m.step.stageId === group?.stage.id && m.step.part === group.part,
  );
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
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={(m) => m.id}
        loading={isLoading}
        error={error}
        empty={t.noMachines}
        onOpen={canSetup ? setOpen : undefined}
      />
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
