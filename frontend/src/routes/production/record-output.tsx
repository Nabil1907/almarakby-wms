import { useState } from 'react';
import { EmptyState } from '../../components/empty-state';
import { useUrlFilters } from '../../components/filter-toolbar';
import { LoadError } from '../../components/load-error';
import { PageHeader } from '../../components/page-header';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
import { usePermission } from '../../lib/permissions';
import {
  stepGroups,
  useFactoriesFor,
  useStages,
  useWorkstations,
  workstationName,
  type Workstation,
} from '../../lib/production';
import { useOutputSummary } from '../../lib/production-output';
import { Chip } from './chip';
import { MachineSheet } from './machine-sheet';
import { PhoneTabs } from './phone-tabs';

const t = S.prod.phone;

/** سجّل إنتاج, on a phone: the machines of one stage. A tap opens the machine. Always the running week. */
export function RecordOutput() {
  const name = useName();
  const { get, set } = useUrlFilters();
  const { data: stages, error: stagesError } = useStages();
  const { data: machines, error } = useWorkstations();
  const { data: made } = useOutputSummary();
  const factories = useFactoriesFor('production.view');
  const factory = factories.find((f) => f.id === get('factoryId')) ?? factories[0];
  const groups = stepGroups(stages);
  const group = groups.find((g) => g.key === get('group')) ?? groups[0];
  const mayRecord = usePermission('production.output', { factoryId: factory?.id });
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = (machines ?? [])
    .filter(
      (m) =>
        m.factoryId === factory?.id &&
        m.step.stageId === group?.stage.id &&
        m.step.part === group.part,
    )
    .sort(
      (a, b) =>
        a.step.sortOrder - b.step.sortOrder ||
        a.code.localeCompare(b.code, 'en', { numeric: true }),
    );
  const madeOn = (m: Workstation) =>
    (made?.shares ?? [])
      .filter((x) => x.workstation.id === m.id && x.step.id === m.stepId)
      .reduce((sum, x) => sum + x.qty, 0);
  const open = rows.find((m) => m.id === openId);

  return (
    <div className="pt-page">
      <PageHeader title={t.record} subtitle={mayRecord ? t.sub : t.subRead} />
      {factories.length > 1 && (
        <div className="ds-toolbar">
          {factories.map((f) => (
            <Chip
              key={f.id}
              on={f === factory}
              label={name(f)}
              onClick={() => set('factoryId', f.id)}
            />
          ))}
        </div>
      )}
      <div className="ds-toolbar">
        {groups.map((g) => (
          <Chip key={g.key} on={g === group} label={g.label} onClick={() => set('group', g.key)} />
        ))}
      </div>
      {(error ?? stagesError) ? (
        <LoadError error={error ?? stagesError} />
      ) : (
        <ul className="pt-list">
          {rows.map((m) => {
            const row = (
              <>
                <span>
                  <b>{name(m.step)}</b>
                  <small>
                    {workstationName(m)} · {m.worker?.name ?? S.prod.worker.nobody}
                  </small>
                </span>
                <b className="qty">{madeOn(m)}</b>
              </>
            );
            return (
              <li key={m.id}>
                {mayRecord ? (
                  <button type="button" onClick={() => setOpenId(m.id)}>
                    {row}
                  </button>
                ) : (
                  <div>{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {machines && group && rows.length === 0 && (
        <EmptyState>{S.prod.output.noMachines}</EmptyState>
      )}
      {open && group && (
        <MachineSheet machine={open} group={group} onClose={() => setOpenId(null)} />
      )}
      <PhoneTabs />
    </div>
  );
}
